"""PostgreSQL and in-memory record loaders for TransitGraph construction."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from typing import Any, Iterable, Protocol

from .models import EdgeType, GraphEdge, GraphNode


class DBAPICursor(Protocol):
    """Minimal DB-API 2.0 cursor protocol (compatible with psycopg / psycopg2)."""

    def execute(self, query: str, params: tuple[Any, ...] = ...) -> Any: ...
    def fetchall(self) -> list[tuple[Any, ...]]: ...
    def fetchone(self) -> tuple[Any, ...] | None: ...
    def __enter__(self) -> "DBAPICursor": ...
    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> Any: ...


class DBAPIConnection(Protocol):
    """Minimal DB-API 2.0 connection protocol."""

    def cursor(self) -> DBAPICursor: ...


@dataclass(frozen=True)
class RawGraphDataset:
    """Normalized input container passed into build_transit_graph()."""

    dataset_version_id: str
    source_checksum_sha256: str
    verification_status: str
    operator_ids: tuple[str, ...]
    nodes: tuple[GraphNode, ...]
    edges: tuple[GraphEdge, ...]
    generated_at_utc: str = ""


def load_from_records(
    *,
    dataset_version_id: str,
    source_checksum_sha256: str,
    nodes: Iterable[GraphNode],
    edges: Iterable[GraphEdge],
    verification_status: str = "unverified",
    operator_ids: Iterable[str] = (),
    generated_at_utc: str = "",
) -> RawGraphDataset:
    """Builds a RawGraphDataset from in-memory GraphNode/GraphEdge records.

    Intended for SYNTH_* unit tests and dry-run previews without a live DB.
    """
    return RawGraphDataset(
        dataset_version_id=dataset_version_id,
        source_checksum_sha256=source_checksum_sha256,
        verification_status=verification_status,
        operator_ids=tuple(operator_ids),
        nodes=tuple(nodes),
        edges=tuple(edges),
        generated_at_utc=generated_at_utc,
    )


def load_from_postgres(
    conn: DBAPIConnection,
    dataset_version_id: str,
) -> RawGraphDataset:
    """Loads schema-aligned graph records for a specific dataset_version_id from PostgreSQL.

    Queries:
      - dataset_versions
      - operators, metro_lines, stations, station_line_memberships
      - station_connections (TRACK)
      - interchange_connections (INTERCHANGE)
      - walking_transfers (WALK — expanded between endpoint station boarding nodes
        without merging physically separate stations)
    """
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT id::text, COALESCE(checksum_sha256, ''), verification_status
            FROM dataset_versions
            WHERE id = %s
            """,
            (dataset_version_id,),
        )
        version_row = cur.fetchone()
        if version_row is None:
            raise ValueError(f"dataset_version_id not found: '{dataset_version_id}'")

        resolved_version_id, source_checksum, verification_status = version_row

        # 1. Load line-specific boarding nodes (station_line_memberships)
        cur.execute(
            """
            SELECT
              slm.id::text AS node_id,
              s.id::text AS station_id,
              s.name AS station_name,
              ml.id::text AS line_id,
              ml.code AS line_code,
              o.id::text AS operator_id,
              slm.sequence_order,
              s.latitude::double precision,
              s.longitude::double precision
            FROM station_line_memberships slm
            JOIN stations s ON s.id = slm.station_id
            JOIN metro_lines ml ON ml.id = slm.line_id
            JOIN operators o ON o.id = ml.operator_id
            WHERE slm.dataset_version_id = %s
              AND s.is_active = TRUE
            ORDER BY slm.id::text
            """,
            (dataset_version_id,),
        )
        nodes: list[GraphNode] = []
        station_to_nodes: dict[str, list[GraphNode]] = defaultdict(list)
        operator_ids: set[str] = set()

        for row in cur.fetchall():
            node = GraphNode(
                node_id=row[0],
                station_id=row[1],
                station_name=row[2],
                line_id=row[3],
                line_code=row[4],
                operator_id=row[5],
                sequence_order=int(row[6]),
                latitude=float(row[7]) if row[7] is not None else None,
                longitude=float(row[8]) if row[8] is not None else None,
            )
            nodes.append(node)
            station_to_nodes[node.station_id].append(node)
            operator_ids.add(node.operator_id)

        edges: list[GraphEdge] = []

        # 2. Load directed TRACK edges (station_connections)
        cur.execute(
            """
            SELECT
              id::text,
              from_membership_id::text,
              to_membership_id::text,
              line_id::text,
              COALESCE(verified_travel_seconds, estimated_travel_seconds),
              distance_meters
            FROM station_connections
            WHERE dataset_version_id = %s
            ORDER BY id::text
            """,
            (dataset_version_id,),
        )
        for row in cur.fetchall():
            edges.append(
                GraphEdge(
                    edge_id=row[0],
                    from_node_id=row[1],
                    to_node_id=row[2],
                    edge_type=EdgeType.TRACK,
                    duration_sec=int(row[4]) if row[4] is not None else None,
                    distance_m=int(row[5]) if row[5] is not None else None,
                    walk_distance_m=None,
                    line_id=row[3],
                    is_transfer=False,
                    is_operator_change=False,
                    is_paid_area=True,
                    requires_new_ticket=False,
                )
            )

        # 3. Load intra-station INTERCHANGE edges (interchange_connections)
        cur.execute(
            """
            SELECT
              id::text,
              from_membership_id::text,
              to_membership_id::text,
              COALESCE(verified_walk_seconds, estimated_walk_seconds),
              is_paid_area
            FROM interchange_connections
            WHERE dataset_version_id = %s
            ORDER BY id::text
            """,
            (dataset_version_id,),
        )
        for row in cur.fetchall():
            edges.append(
                GraphEdge(
                    edge_id=row[0],
                    from_node_id=row[1],
                    to_node_id=row[2],
                    edge_type=EdgeType.INTERCHANGE,
                    duration_sec=int(row[3]) if row[3] is not None else None,
                    distance_m=None,
                    walk_distance_m=None,
                    line_id=None,
                    is_transfer=True,
                    is_operator_change=False,
                    is_paid_area=bool(row[4]) if row[4] is not None else None,
                    requires_new_ticket=not bool(row[4]) if row[4] is not None else None,
                )
            )

        # 4. Load inter-station WALK edges (walking_transfers)
        cur.execute(
            """
            SELECT
              id::text,
              from_station_id::text,
              to_station_id::text,
              from_operator_id::text,
              to_operator_id::text,
              distance_meters,
              COALESCE(verified_walk_seconds, estimated_walk_seconds),
              is_paid_area_transfer,
              requires_separate_ticket
            FROM walking_transfers
            WHERE dataset_version_id = %s
            ORDER BY id::text
            """,
            (dataset_version_id,),
        )
        for row in cur.fetchall():
            wt_id, from_st, to_st, from_op, to_op, dist_m, walk_sec, is_paid, req_ticket = row
            from_nodes = station_to_nodes.get(from_st, [])
            to_nodes = station_to_nodes.get(to_st, [])
            for fn in from_nodes:
                for tn in to_nodes:
                    edges.append(
                        GraphEdge(
                            edge_id=f"{wt_id}__{fn.node_id}__{tn.node_id}",
                            from_node_id=fn.node_id,
                            to_node_id=tn.node_id,
                            edge_type=EdgeType.WALK,
                            duration_sec=int(walk_sec) if walk_sec is not None else None,
                            distance_m=None,
                            walk_distance_m=int(dist_m) if dist_m is not None else None,
                            line_id=None,
                            is_transfer=True,
                            is_operator_change=(from_op != to_op),
                            is_paid_area=bool(is_paid) if is_paid is not None else None,
                            requires_new_ticket=bool(req_ticket) if req_ticket is not None else None,
                        )
                    )

    return RawGraphDataset(
        dataset_version_id=resolved_version_id,
        source_checksum_sha256=source_checksum,
        verification_status=verification_status,
        operator_ids=tuple(sorted(operator_ids)),
        nodes=tuple(nodes),
        edges=tuple(edges),
    )
