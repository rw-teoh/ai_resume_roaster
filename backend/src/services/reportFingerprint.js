import { createHash } from "node:crypto";

function normalizedText(value) {
  return String(value || "").replace(/\s+/gu, " ").trim().toLocaleLowerCase("en-US");
}

function hash(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function reportOwnerFingerprint(contentDigest, owner) {
  const identity = owner.userId ? `user:${owner.userId}` : `guest:${owner.guestHash}`;
  return hash(`${identity}:${contentDigest}`);
}

export function createReportContentHashes({ sections, jobDescription }, owner) {
  const digest = hash(JSON.stringify({
    sections: sections.map(({ id, heading, text }) => ({
      id: normalizedText(id),
      heading: normalizedText(heading),
      text: normalizedText(text),
    })),
    jobDescription: normalizedText(jobDescription),
  }));
  return {
    contentDigest: digest,
    contentFingerprint: reportOwnerFingerprint(digest, owner),
  };
}
