import { describe, expect, it } from "bun:test";
import {
  createPlaneSignature,
  getIssueProjectContext,
  verifyPlaneSignature,
} from "./plane";

const HEX_SIGNATURE_REGEX = /^[0-9a-f]{64}$/;

describe("Plane signature helpers", () => {
  const secret = "plane_wh_test_secret";
  const rawBody = JSON.stringify({ action: "created", event: "issue" });

  it("creates and verifies a valid Plane signature", () => {
    const signature = createPlaneSignature(rawBody, secret);

    expect(signature).toMatch(HEX_SIGNATURE_REGEX);
    expect(verifyPlaneSignature(rawBody, signature, secret)).toBe(true);
  });

  it("rejects missing malformed and mismatched Plane signatures", () => {
    expect(verifyPlaneSignature(rawBody, null, secret)).toBe(false);
    expect(verifyPlaneSignature(rawBody, "1234", secret)).toBe(false);
    expect(
      verifyPlaneSignature(
        rawBody,
        "0000000000000000000000000000000000000000000000000000000000000000",
        secret
      )
    ).toBe(false);
  });
});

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

  it("returns null when issue project context has invalid UUID fields", () => {
    expect(
      getIssueProjectContext({
        id: "not-a-uuid",
        project_id: "22222222-2222-4222-8222-222222222222",
      })
    ).toBeNull();
    expect(
      getIssueProjectContext({
        id: "11111111-1111-4111-8111-111111111111",
        project_id: "not-a-uuid",
      })
    ).toBeNull();
  });
});
