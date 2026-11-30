import { z } from "zod";
import type { ToolDefinition } from "./tools.types";

export const SearchDatabaseInputSchema = z
  .object({
    query: z.string().trim().min(1).max(120),
  })
  .strict();

export type SearchDatabaseInput = z.infer<
  typeof SearchDatabaseInputSchema
>;

export interface CustomerRecord {
  id: string;
  name: string;
  email: string;
  plan: "starter" | "pro" | "enterprise";
  status: "active" | "suspended";
}

export interface CustomerSearchResult {
  query: string;
  count: number;
  records: CustomerRecord[];
  mock: true;
}

const CUSTOMERS: readonly CustomerRecord[] = [
  {
    id: "cust_123",
    name: "Ana Ribeiro",
    email: "ana.ribeiro@example.com",
    plan: "pro",
    status: "active",
  },
  {
    id: "cust_456",
    name: "Bruno Costa",
    email: "bruno.costa@example.com",
    plan: "starter",
    status: "active",
  },
  {
    id: "cust_789",
    name: "Carla Mendes",
    email: "carla.mendes@example.com",
    plan: "enterprise",
    status: "suspended",
  },
];

const STOP_WORDS = new Set([
  "customer",
  "customers",
  "client",
  "clients",
  "user",
  "users",
  "record",
  "records",
  "find",
  "search",
  "get",
  "show",
  "lookup",
  "looking",
  "for",
  "the",
  "a",
  "an",
  "cliente",
  "clientes",
  "usuario",
  "usuarios",
  "cadastro",
  "cadastros",
  "buscar",
  "busque",
  "encontre",
  "encontrar",
  "localizar",
  "consulte",
  "consultar",
  "para",
  "de",
  "do",
  "da",
  "o",
]);

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

export function searchCustomers(
  input: SearchDatabaseInput,
): CustomerSearchResult {
  const normalizedQuery = normalize(input.query);
  const tokens = normalizedQuery
    .replace(/[^\p{L}\p{N}_]+/gu, " ")
    .split(/\s+/)
    .filter((token) => token.length > 0 && !STOP_WORDS.has(token));

  const effectiveTokens = tokens.length > 0 ? tokens : [normalizedQuery];

  const records = CUSTOMERS.filter((record) => {
    const haystack = normalize(
      `${record.id} ${record.name} ${record.email} ${record.plan} ${record.status}`,
    );
    return effectiveTokens.every((token) => haystack.includes(token));
  }).slice(0, 5);

  return {
    query: input.query,
    count: records.length,
    records: records.map((record) => ({ ...record })),
    mock: true,
  };
}

export const databaseTool: ToolDefinition<SearchDatabaseInput> = {
  name: "search_database",
  description:
    "Search a small in-memory mock customer database by customer ID, name, or email. " +
    "Call this tool when the user asks to find, look up, or search for a customer or account record. " +
    "The records are fictional and must be presented to the user as mock data, not real customer data.",
  parameters: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description:
          "Search text such as a customer ID, name, or email. Example: \"customer 123\" or \"ana.ribeiro@example.com\".",
      },
    },
    required: ["query"],
    additionalProperties: false,
  },
  inputSchema: SearchDatabaseInputSchema,
  timeoutMs: 1000,
  permissions: ["customers:read"],
  execute: (input) => searchCustomers(input),
};
