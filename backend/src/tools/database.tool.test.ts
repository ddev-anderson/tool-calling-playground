import { describe, expect, it } from "vitest";
import {
  SearchDatabaseInputSchema,
  databaseTool,
  searchCustomers,
} from "./database.tool";

describe("searchCustomers", () => {
  it("finds customer 123", () => {
    const result = searchCustomers({ query: "customer 123" });

    expect(result.count).toBe(1);
    expect(result.records[0]).toMatchObject({
      id: "cust_123",
      name: "Ana Ribeiro",
    });
    expect(result.mock).toBe(true);
  });

  it("ignores common command words in the query", () => {
    const result = searchCustomers({ query: "Find customer 123" });

    expect(result.count).toBe(1);
    expect(result.records[0]?.id).toBe("cust_123");
  });

  it("searches by customer name", () => {
    const result = searchCustomers({ query: "Bruno" });

    expect(result.count).toBe(1);
    expect(result.records[0]?.email).toBe("bruno.costa@example.com");
  });

  it("searches by email", () => {
    const result = searchCustomers({
      query: "ana.ribeiro@example.com",
    });

    expect(result.count).toBe(1);
    expect(result.records[0]?.name).toBe("Ana Ribeiro");
  });

  it("returns an empty successful result when nothing matches", () => {
    const result = searchCustomers({ query: "customer 999" });

    expect(result.count).toBe(0);
    expect(result.records).toEqual([]);
    expect(result.mock).toBe(true);
  });
});

describe("SearchDatabaseInputSchema", () => {
  it("accepts a query", () => {
    expect(
      SearchDatabaseInputSchema.safeParse({ query: "customer 123" })
        .success,
    ).toBe(true);
  });

  it("rejects an empty query", () => {
    expect(
      SearchDatabaseInputSchema.safeParse({ query: "   " }).success,
    ).toBe(false);
  });

  it("rejects extra arguments", () => {
    expect(
      SearchDatabaseInputSchema.safeParse({
        query: "customer 123",
        table: "customers",
      }).success,
    ).toBe(false);
  });
});

describe("databaseTool definition", () => {
  it("describes the mock database and function schema", () => {
    expect(databaseTool.name).toBe("search_database");
    expect(databaseTool.description).toContain("mock");
    expect(databaseTool.parameters).toMatchObject({
      type: "object",
      required: ["query"],
      additionalProperties: false,
    });
  });
});
