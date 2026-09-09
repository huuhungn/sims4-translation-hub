from __future__ import annotations

from pathlib import Path
import sys


def main() -> int:
    force = "--force" in sys.argv[1:]

    try:
        from graphify.analyze import god_nodes, surprising_connections, suggest_questions
        from graphify.build import build_from_json
        from graphify.cluster import cluster, score_all
        from graphify.detect import detect
        from graphify.export import to_json
        from graphify.extract import extract
        from graphify.report import generate
    except Exception as exc:
        print(f"[graphify refresh] Failed to import graphify: {exc}")
        return 1

    root = Path(".").resolve()

    try:
        detected = detect(root)
        code_files = [Path(path) for path in detected.get("files", {}).get("code", [])]
        code_files = [path for path in code_files if path.exists()]

        if not code_files:
            print("[graphify refresh] No code files found - nothing to rebuild.")
            return 0

        result = extract(code_files)
        graph = build_from_json(result)
        communities = cluster(graph)
        cohesion = score_all(graph, communities)
        gods = god_nodes(graph)
        surprises = surprising_connections(graph, communities)
        labels = {community_id: f"Community {community_id}" for community_id in communities}
        questions = suggest_questions(graph, communities, labels)

        detection_summary = {
            "files": {"code": [str(path) for path in code_files], "document": [], "paper": [], "image": []},
            "total_files": len(code_files),
            "total_words": detected.get("total_words", 0),
            "warning": detected.get("warning"),
            "skipped_sensitive": detected.get("skipped_sensitive", []),
        }

        out = root / "graphify-out"
        out.mkdir(exist_ok=True)
        report = generate(
            graph,
            communities,
            cohesion,
            labels,
            gods,
            surprises,
            detection_summary,
            {"input": 0, "output": 0},
            str(root),
            suggested_questions=questions,
        )
        (out / "GRAPH_REPORT.md").write_text(report, encoding="utf-8")
        to_json(graph, communities, str(out / "graph.json"), force=force)

        flag = out / "needs_update"
        if flag.exists():
            flag.unlink()

        print(
            f"[graphify refresh] Rebuilt code graph: {graph.number_of_nodes()} nodes, "
            f"{graph.number_of_edges()} edges, {len(communities)} communities"
        )
        return 0
    except Exception as exc:
        print(f"[graphify refresh] Rebuild failed: {exc}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
