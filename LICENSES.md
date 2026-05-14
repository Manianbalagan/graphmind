# Dependency License Audit

> All GraphMind runtime and development dependencies are open source.
> No proprietary, commercial, or paid licenses are required.

---

## npm / Node.js Packages

| Package | License | Notes |
|---|---|---|
| `@anthropic-ai/sdk` | MIT | No restrictions |
| `@modelcontextprotocol/sdk` | MIT | No restrictions |
| `@xenova/transformers` | Apache-2.0 | Requires attribution |
| `adm-zip` | MIT | No restrictions |
| `chokidar` | MIT | No restrictions |
| `commander` | MIT | No restrictions |
| `express` | MIT | No restrictions |
| `multer` | MIT | No restrictions |
| `neo4j-driver` | Apache-2.0 | Client driver only; see Neo4j CE below |
| `tree-sitter` | MIT | No restrictions |
| `tree-sitter-c` | MIT | No restrictions |
| `tree-sitter-c-sharp` | MIT | No restrictions |
| `tree-sitter-cpp` | MIT | No restrictions |
| `tree-sitter-go` | MIT | No restrictions |
| `tree-sitter-java` | MIT | No restrictions |
| `tree-sitter-python` | MIT | No restrictions |
| `tree-sitter-ruby` | MIT | No restrictions |
| `tree-sitter-rust` | MIT | No restrictions |
| `tree-sitter-typescript` | MIT | No restrictions |
| `ts-morph` | MIT | No restrictions |
| `tsx` *(dev)* | MIT | No restrictions |
| `typescript` *(dev)* | Apache-2.0 | No restrictions |

---

## Frontend (CDN)

| Component | License | Notes |
|---|---|---|
| Cytoscape.js 3.29.2 (cdnjs) | MIT | No restrictions |

---

## Runtime Infrastructure

| Component | License | Notes |
|---|---|---|
| Neo4j Community Edition | **GPLv3** | See note below |

### Neo4j Community Edition — GPLv3 Note

Neo4j CE is fully open source under GPLv3 (strong copyleft). This is safe for GraphMind's use case for the following reasons:

- GraphMind **connects to** Neo4j over the network as an external database server — it does not embed or modify the Neo4j binary.
- GPLv3 copyleft does **not** cross a network boundary (unlike AGPLv3). Your application code is not required to be GPL-licensed simply because it talks to a GPLv3 server.
- The obligation to open-source modifications only applies if you **modify and redistribute the Neo4j binary itself** — which GraphMind does not do.

**No commercial Neo4j license is needed** for standard self-hosted use. If you ever require Enterprise features (clustering, advanced security, hot backups), a paid Neo4j Enterprise license would be necessary.

---

## Summary

| Category | Count | Licenses used |
|---|---|---|
| MIT | 20 | MIT |
| Apache-2.0 | 3 | @xenova/transformers, neo4j-driver, typescript |
| GPLv3 (infrastructure only) | 1 | Neo4j Community Edition |

**No proprietary dependencies. No commercial licenses required.**

---

*Audited: 2026-05-12 · GraphMind v0.2.0*
