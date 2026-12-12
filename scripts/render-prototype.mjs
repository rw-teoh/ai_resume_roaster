import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourcePath = path.join(root, "docs", "design", "night-desk-reference.dc.html");
const defaultOutput = path.join(root, "docs", "design", "rendered-reference");
const requestedState = process.argv[2] || "all";
const outputDirectory = path.resolve(process.argv[3] || defaultOutput);
const allowedStates = ["home", "marking", "results", "reports"];

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function lookup(expression, context) {
  return expression.trim().split(".").reduce((value, key) => value?.[key], context);
}

function attribute(tag, name) {
  const found = tag.match(new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`, "u"));
  return found?.[2];
}

function matchingBlockEnd(source, start) {
  const tags = /<\/?sc-(?:if|for)\b[^>]*>/giu;
  tags.lastIndex = start;
  let depth = 0;
  let match;
  while ((match = tags.exec(source))) {
    if (match[0].startsWith("</")) depth -= 1;
    else depth += 1;
    if (depth === 0) return { closeStart: match.index, end: tags.lastIndex };
  }
  throw new Error("Unclosed sc-if/sc-for block in the prototype.");
}

function renderBindings(source, context) {
  const block = /<sc-(if|for)\b[^>]*>/giu;
  let output = "";
  let cursor = 0;

  while (cursor < source.length) {
    block.lastIndex = cursor;
    const opening = block.exec(source);
    if (!opening) {
      output += source.slice(cursor);
      break;
    }

    output += source.slice(cursor, opening.index);
    const bounds = matchingBlockEnd(source, opening.index);
    const bodyStart = opening.index + opening[0].length;
    const body = source.slice(bodyStart, bounds.closeStart);
    const kind = opening[1].toLowerCase();
    const expression = attribute(opening[0], kind === "if" ? "value" : "list")
      ?.replace(/^\{\{\s*|\s*\}\}$/gu, "");

    if (kind === "if") {
      if (lookup(expression || "", context)) output += renderBindings(body, context);
    } else {
      const variable = attribute(opening[0], "as");
      const items = lookup(expression || "", context);
      if (!variable || !Array.isArray(items)) {
        throw new Error(`Invalid sc-for list or variable: ${expression || "unknown"}`);
      }
      for (const item of items) {
        output += renderBindings(body, { ...context, [variable]: item });
      }
    }
    cursor = bounds.end;
  }

  return output
    .replace(/<sc-(?:if|for)\b[^>]*>|<\/sc-(?:if|for)>/giu, "")
    .replace(/\{\{\s*([^{}]+?)\s*\}\}/gu, (_match, expression) => {
      const value = lookup(expression, context);
      if (value === undefined || typeof value === "function") {
        throw new Error(`Unresolved prototype binding: {{ ${expression} }}`);
      }
      return escapeHtml(value);
    });
}

function heatOptions(selected) {
  return ["Mild", "Medium", "Savage"].map((name) => {
    const on = name === selected;
    return {
      name,
      on,
      bg: on ? "#a5150d" : "transparent",
      fg: on ? "#fff" : "#22242a",
      darkFg: on ? "#fff" : "#ece6d8",
    };
  });
}

function stateContext(state) {
  const heat = "Medium";
  const copy = {
    Mild: ["Lovely qualities. Can we show them instead?", "Which projects? Tell us one.", "These two can safely go.", "There is good work in here. Your bullet points just have not introduced it yet."],
    Medium: ["Everyone says this. Prove it.", "Various? Tasks? This says nothing.", "In this decade, we assume it.", "Your experience is doing the work, but your bullet points are keeping it a secret."],
    Savage: ["Three adjectives, zero evidence.", "This line could describe a houseplant.", '"Internet." Bold of you.', "This resume reports that you attended work. What happened there remains classified."],
  }[heat];
  const selectedTab = "Fixes";
  const scores = [
    ["Professional summary", 35, "Adjectives without evidence or a target role."],
    ["Experience and achievements", 32, "Duties are listed, outcomes are not."],
    ["Skills", 58, "Relevant stack, diluted by basic items."],
    ["Education and certifications", 65, "Clear, but no dates."],
    ["Grammar and spelling", 88, "No obvious errors."],
    ["ATS compatibility", 60, "Estimated from text: standard headings, few job keywords."],
    ["Readability", 55, "Judged from text only. Visual layout is not assessed."],
  ].map(([name, score, note]) => ({ name, score, note, width: `${score}%` }));
  const reports = [
    ["draft-1.pdf", "2 Dec 2026", 48, "-1.5deg"],
    ["draft-2.pdf", "5 Dec 2026", 63, "1deg"],
    ["draft-3.docx", "8 Dec 2026", 74, "-0.5deg"],
  ].map(([file, date, score, tilt]) => ({ file, date, score, tilt }));
  const tabs = ["Fixes", "Rewrites", "Job match", "Scores"].map((name) => ({
    name,
    on: selectedTab === name,
    line: selectedTab === name ? "#e9b96e" : "transparent",
  }));
  const screen = state === "home" ? "home" : state === "reports" ? "reports" : state;

  return {
    isHome: screen === "home",
    isMarking: screen === "marking",
    isResults: screen === "results",
    isDesk: screen === "marking" || screen === "results",
    isReports: screen === "reports",
    heats: heatOptions(heat),
    tabs,
    scores,
    reports,
    n1: copy[0],
    n2: copy[1],
    n3: copy[2],
    roast: copy[3],
    hasFile: false,
    noFile: true,
    ctaBg: "#6f6a5e",
    status: "Checking your achievements...",
    inked: true,
    tabFixes: selectedTab === "Fixes",
    tabRewrites: selectedTab === "Rewrites",
    tabJob: selectedTab === "Job match",
    tabScores: selectedTab === "Scores",
    copyLabel: "Copy sentence",
    downloaded: false,
    signOpen: false,
  };
}

function makeDocument(source, state) {
  const noPrototypeScript = source
    .replace(/<script\s+src=["'][^"']*support\.js["']\s*><\/script>/giu, "")
    .replace(/<script\s+type=["']text\/x-dc["'][\s\S]*?<\/script>/giu, "")
    .replace(/<helmet>|<\/helmet>|<\/?x-dc>/giu, "")
    .replace(/\s+on[a-z]+\s*=\s*(["'])[\s\S]*?\1/giu, "");
  const rendered = renderBindings(noPrototypeScript, stateContext(state))
    .replace(/\s+disabled="false"/giu, "")
    .replace(/\s+disabled="true"/giu, " disabled")
    .replace(/<html\b[^>]*>/iu, '<html lang="en">')
    .replace("</head>", '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="prototype-state" content="' + state + '"></head>');

  if (/\{\{|\bsc-(?:if|for)\b|<x-dc\b|<helmet\b/iu.test(rendered)) {
    throw new Error(`The ${state} render still contains design-canvas syntax.`);
  }
  return rendered;
}

if (requestedState !== "all" && !allowedStates.includes(requestedState)) {
  throw new Error(`Choose one state: ${allowedStates.join(", ")}, or all.`);
}

const source = await readFile(sourcePath, "utf8");
await mkdir(outputDirectory, { recursive: true });
for (const state of requestedState === "all" ? allowedStates : [requestedState]) {
  const outputPath = path.join(outputDirectory, `${state}.html`);
  await writeFile(outputPath, makeDocument(source, state), "utf8");
  console.log(outputPath);
}
