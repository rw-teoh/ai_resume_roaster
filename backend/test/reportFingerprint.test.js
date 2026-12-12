import assert from "node:assert/strict";
import test from "node:test";
import { createReportContentHashes } from "../src/services/reportFingerprint.js";

test("content fingerprints normalize whitespace but include owner and job description", () => {
  const first = createReportContentHashes({
    sections: [{ id: "experience", heading: "Experience", text: "Built software\nfor customers." }],
    jobDescription: "React developer",
  }, { userId: "user-a", guestHash: null });
  const normalized = createReportContentHashes({
    sections: [{ id: " EXPERIENCE ", heading: " experience ", text: "BUILT   SOFTWARE for customers." }],
    jobDescription: " React   developer ",
  }, { userId: "user-a", guestHash: null });
  const differentOwner = createReportContentHashes({
    sections: [{ id: "experience", heading: "Experience", text: "Built software for customers." }],
    jobDescription: "React developer",
  }, { userId: "user-b", guestHash: null });
  const differentJob = createReportContentHashes({
    sections: [{ id: "experience", heading: "Experience", text: "Built software for customers." }],
    jobDescription: "Vue developer",
  }, { userId: "user-a", guestHash: null });

  assert.equal(first.contentDigest, normalized.contentDigest);
  assert.equal(first.contentFingerprint, normalized.contentFingerprint);
  assert.notEqual(first.contentFingerprint, differentOwner.contentFingerprint);
  assert.notEqual(first.contentDigest, differentJob.contentDigest);
  assert.doesNotMatch(JSON.stringify(first), /Built software|React/u);
});
