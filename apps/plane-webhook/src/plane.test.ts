import { describe, expect, it } from "bun:test";
import { getIssueProjectContext } from "./plane";

describe("getIssueProjectContext", () => {
  it("returns issue and project ids from project_id", () => {
    expect(
      getIssueProjectContext({
        id: "11111111-1111-4111-8111-111111111111",
        project_id: "22222222-2222-4222-8222-222222222222",
        project: "33333333-3333-4333-8333-333333333333",
      })
    ).toEqual({
      issueId: "11111111-1111-4111-8111-111111111111",
      projectId: "22222222-2222-4222-8222-222222222222",
    });
  });

  it("returns issue and project ids from project when project_id is missing", () => {
    expect(
      getIssueProjectContext({
        id: "11111111-1111-4111-8111-111111111111",
        project: "22222222-2222-4222-8222-222222222222",
      })
    ).toEqual({
      issueId: "11111111-1111-4111-8111-111111111111",
      projectId: "22222222-2222-4222-8222-222222222222",
    });
  });

  it("returns null when project context is missing", () => {
    expect(
      getIssueProjectContext({
        id: "11111111-1111-4111-8111-111111111111",
      })
    ).toBeNull();
  });
});
