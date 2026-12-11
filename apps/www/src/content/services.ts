/** What runs where once the stack is up; shared by the install page and llms.txt. */
export type ServiceRow = {
  name: string;
  endpoint: string;
  role: string;
};

export const SERVICES: readonly ServiceRow[] = [
  {
    name: "dashboard",
    endpoint: "http://localhost:4860",
    role: "Memory console, graph explorer, and agent chat",
  },
  {
    name: "mcp-server",
    endpoint: "http://localhost:4861/mcp",
    role: "Streamable HTTP & stdio MCP tool server",
  },
  {
    name: "web-extractor",
    endpoint: "http://localhost:4862",
    role: "Isolated SSRF-safe web & byte extraction service",
  },
  {
    name: "ingestion-worker",
    endpoint: "(daemon)",
    role: "Required — drains ingestion_jobs queue",
  },
  {
    name: "postgres",
    endpoint: "localhost:5433",
    role: "PostgreSQL 17 + pgvector storage",
  },
];
