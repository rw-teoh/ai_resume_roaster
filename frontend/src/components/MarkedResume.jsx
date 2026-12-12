import { useLayoutEffect, useRef, useState } from "react";

function MarkedText({ text, marks, delays, replayKey }) {
  const ranges = marks
    .map((mark, index) => {
      const start = text.indexOf(mark.quote);
      return start < 0 ? null : {
        ...mark,
        start,
        end: start + mark.quote.length,
        delay: delays?.[mark.annotationId] ?? delays?.[index],
        annotationId: mark.annotationId || `annotation-${index}`,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.start - b.start);
  const nonOverlapping = ranges.filter((range, index) => index === 0 || range.start >= ranges[index - 1].end);

  if (nonOverlapping.length !== marks.length) {
    console.warn("A resume annotation was omitted because its quote did not match the displayed text.");
  }

  let cursor = 0;
  const parts = [];
  nonOverlapping.forEach((range) => {
    if (range.start > cursor) parts.push(text.slice(cursor, range.start));
    parts.push(
      <span
        className={`marked-phrase mark-${range.type}`}
        key={`${replayKey}-${range.start}`}
        data-annotation-id={range.annotationId}
        style={{ "--draw-delay": `${range.delay ?? 0.9}s` }}
      >
        {range.quote}
        <svg
          className={`ink-annotation ink-${range.type}`}
          aria-hidden="true"
          viewBox={range.type === "circle" ? "0 0 100 30" : "0 0 100 10"}
          preserveAspectRatio="none"
        >
          {range.type === "circle" ? (
            <path pathLength="1" d="M8 8 C30 -2 80 0 97 10 C106 22 70 31 40 29 C10 28 -4 20 5 9 C12 3 26 2 38 3" />
          ) : range.type === "strike" ? (
            <path pathLength="1" d="M0 6 C25 3 55 8 100 3" />
          ) : (
            <path pathLength="1" d="M0 5 Q6 0 12 5 T25 5 T37 5 T50 5 T62 5 T75 5 T87 5 T100 5" />
          )}
        </svg>
      </span>,
    );
    cursor = range.end;
  });
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

function ResumeSectionRow({ section, sectionMarks, reportNotes, replayKey, sequenceDelays }) {
  const rowRef = useRef(null);
  const copyRef = useRef(null);
  const noteRefs = useRef(new Map());
  const [extraSpace, setExtraSpace] = useState(0);
  const lines = section.text.split("\n");
  const hasMultilineMark = sectionMarks.some((mark) => mark.quote.includes("\n"));
  useLayoutEffect(() => {
    const positionNotes = () => {
      const row = rowRef.current;
      const copy = copyRef.current;
      if (!row || !copy) return;
      if (window.matchMedia && window.matchMedia("(max-width: 760px)").matches) {
        noteRefs.current.forEach((element) => element.style.removeProperty("--note-top"));
        setExtraSpace(0);
        return;
      }

      const copyTop = copy.getBoundingClientRect().top;
      const heading = copy.querySelector("h2");
      const defaultTop = heading ? heading.offsetTop + heading.offsetHeight + 4 : 0;
      let nextFreeTop = 0;
      let finalBottom = 0;
      reportNotes.forEach((note) => {
        const element = noteRefs.current.get(note.id);
        if (!element) return;
        const anchor = note.annotationId
          ? [...row.querySelectorAll("[data-annotation-id]")].find((item) => item.dataset.annotationId === note.annotationId)
          : null;
        const anchorRect = anchor?.getBoundingClientRect();
        const requestedTop = anchorRect
          ? Math.max(0, anchorRect.top - copyTop)
          : defaultTop;
        const top = Math.max(requestedTop, nextFreeTop);
        element.style.setProperty("--note-top", `${top}px`);
        nextFreeTop = top + element.offsetHeight + 6;
        finalBottom = nextFreeTop;
      });
      setExtraSpace(Math.max(0, finalBottom - copy.offsetHeight));
    };

    positionNotes();
    window.addEventListener("resize", positionNotes);
    document.fonts?.ready.then(positionNotes);
    const observer = typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(positionNotes);
    if (copyRef.current) observer?.observe(copyRef.current);
    return () => {
      window.removeEventListener("resize", positionNotes);
      observer?.disconnect();
    };
  }, [reportNotes, section.text]);

  return (
    <section
      className="resume-section-row"
      ref={rowRef}
      style={{ "--note-extra-space": `${extraSpace}px` }}
    >
      <div className="resume-section-copy" ref={copyRef}>
        <h2>{section.heading}</h2>
        <p>
          {hasMultilineMark ? (
            <MarkedText text={section.text} marks={sectionMarks} delays={sequenceDelays} replayKey={replayKey} />
          ) : lines.map((line, lineIndex) => (
            <span className={section.id === "experience" && lineIndex === 0 ? "resume-role" : ""} key={`${section.id}-${lineIndex}`}>
              {lineIndex > 0 && <br />}
              <MarkedText
                text={line}
                marks={sectionMarks.filter((mark) => line.includes(mark.quote))}
                delays={sequenceDelays}
                replayKey={replayKey}
              />
            </span>
          ))}
        </p>
      </div>
      <div className="resume-note-column" aria-label={`${section.heading} editor notes`}>
        {reportNotes.map((note) => (
          <aside
            className={`pen-note${note.placementReason ? " pen-note-unplaced" : ""}`}
            key={note.id}
            ref={(element) => {
              if (element) noteRefs.current.set(note.id, element);
              else noteRefs.current.delete(note.id);
            }}
            style={{ "--write-delay": `${note.delay}s` }}
            aria-label={`Editor note: ${note.text}${note.placementReason ? ` No mark placed: ${placementReasonText(note.placementReason)}` : ""}`}
          >
            {note.text}
            {note.placementReason && (
              <span className="pen-note-reason">{placementReasonText(note.placementReason)}</span>
            )}
          </aside>
        ))}
      </div>
    </section>
  );
}

function resumeHeader(section) {
  if (!section || !["OTHER", "Resume"].includes(section.heading)) return null;
  const [name, contact, ...body] = section.text.split("\n");
  if (!name || !contact || !/(?:@|https?:\/\/|www\.|(?:\+?\d[\d().\s-]{6,}\d))/iu.test(contact)) return null;
  return { sectionId: section.id, name, contact, body: body.join("\n").trim() };
}

export default function MarkedResume({
  heat,
  report = null,
  replayKey = 0,
  animate = true,
}) {
  const sections = report?.sections || [];
  const header = resumeHeader(sections[0]);
  const displaySections = header
    ? sections.map((section, index) => (
      index === 0 ? { ...section, text: header.body } : section
    )).filter((section) => section.text)
    : sections;
  const score = report?.analysis?.overallScore ?? null;
  const scoreLabel = report?.analysis?.scoreLabel || "";
  const marks = report?.analysis?.marks || [];
  const annotatedMarks = marks.map((mark, index) => ({ ...mark, annotationId: `annotation-${index}` }));
  const activeMarks = annotatedMarks.filter((mark) => {
    const section = sections.find((item) => item.id === mark.sectionId);
    return mark.placement?.status !== "note_only" && Boolean(section?.text.includes(mark.quote));
  });
  const unplacedMarks = annotatedMarks.filter((mark) => !activeMarks.includes(mark));
  const sequenceDelayById = Object.fromEntries(activeMarks.map((mark, index) => [mark.annotationId, 0.9 + index * 0.9]));
  const headerMarks = header
    ? activeMarks.filter((mark) => mark.sectionId === header.sectionId
      && (header.name.includes(mark.quote) || header.contact.includes(mark.quote)))
    : [];
  const sectionNotes = report?.analysis?.sectionNotes || [];
  const stampDelay = 1.7 + activeMarks.length * 0.9 + sectionNotes.length * 0.5;
  const orphanMarks = unplacedMarks.filter((mark) => !displaySections.some((section) => section.id === mark.sectionId));
  const orphanSectionNotes = sectionNotes.filter((note) => !displaySections.some((section) => section.id === note.sectionId));

  return (
    <article
      className={`resume-paper${animate ? " is-animated" : " is-static"}`}
      aria-label={report ? "Marked resume" : "Resume processing paper"}
    >
      {header ? (
        <>
          <div className="resume-name">
            <MarkedText
              text={header.name}
              marks={headerMarks.filter((mark) => header.name.includes(mark.quote))}
              delays={sequenceDelayById}
              replayKey={replayKey}
            />
          </div>
          <div className="resume-contact">
            <MarkedText
              text={header.contact}
              marks={headerMarks.filter((mark) => header.contact.includes(mark.quote))}
              delays={sequenceDelayById}
              replayKey={replayKey}
            />
          </div>
        </>
      ) : report && <div className="resume-name">Resume</div>}
      {unplacedMarks.length > 0 && (
        <p className="annotation-placement-note" role="status">
          {activeMarks.length} of {marks.length} marks placed. Notes without a safe text match are shown without ink.
        </p>
      )}
      {displaySections.map((section) => {
        const sectionMarks = activeMarks.filter((mark) => mark.sectionId === section.id);
        const reportNotes = [
          ...sectionNotes
            .filter((item) => item.sectionId === section.id)
            .map((item, index) => ({
              id: `${section.id}-section-note-${index}`,
              text: item.note[heat.toLowerCase()],
              delay: 0.9 + activeMarks.length * 0.9 + index * 0.5,
            })),
          ...annotatedMarks.filter((mark) => mark.sectionId === section.id).map((mark) => {
            const markIndex = activeMarks.findIndex((activeMark) => activeMark.annotationId === mark.annotationId);
            return {
              id: `${section.id}-mark-note-${mark.annotationId}`,
              annotationId: mark.placement?.status === "note_only" ? null : mark.annotationId,
              text: mark.note?.[heat.toLowerCase()],
              delay: markIndex >= 0 ? sequenceDelayById[mark.annotationId] + 0.6 : 0,
              placementReason: mark.placement?.status === "note_only" ? mark.placement.reason : null,
            };
          }).filter((item) => item.text),
        ];
        return (
          <ResumeSectionRow
            section={section}
            sectionMarks={sectionMarks}
            reportNotes={reportNotes}
            replayKey={replayKey}
            sequenceDelays={sequenceDelayById}
            key={section.id}
          />
        );
      })}
      {(orphanMarks.length > 0 || orphanSectionNotes.length > 0) && (
        <aside className="pen-note orphan-pen-notes">
          <strong>Notes without a matching paper section</strong>
          {orphanSectionNotes.map((item, index) => {
            const note = item.note?.[heat.toLowerCase()];
            return note ? <p key={`orphan-section-${index}`}>{note}</p> : null;
          })}
          {orphanMarks.map((mark, index) => {
            const note = mark.note?.[heat.toLowerCase()];
            return note ? (
              <p key={`${index}-${mark.placement?.reason || "unplaced"}`}>
                {note}
                <span className="pen-note-reason">{placementReasonText(mark.placement?.reason || "section_not_found")}</span>
              </p>
            ) : null;
          })}
        </aside>
      )}
      {score !== null && (
        <div className="score-row">
          {report?.extraction?.truncated && (
            <p className="score-context-note">
              This score reflects a partial text extract; missing sections were not assessed.
            </p>
          )}
          <div
            className="score-stamp"
            style={{ "--stamp-delay": `${stampDelay}s` }}
            role="img"
            aria-label={`Score ${score} out of 100, ${scoreLabel.toLowerCase()}`}
          >
            <div>{score}/100</div>
            <span>{scoreLabel}</span>
          </div>
        </div>
      )}
      <ol className="visually-hidden" aria-label="Editor annotations">
        {activeMarks.map((mark) => (
          <li key={mark.quote}>
            {mark.type} marking on “{mark.quote}”. Note: {mark.note?.[heat.toLowerCase()] || ""}
          </li>
        ))}
        {unplacedMarks.map((mark, index) => {
          const section = sections.find((candidate) => candidate.id === mark.sectionId);
          const note = mark.note?.[heat.toLowerCase()];
          return note ? (
            <li key={`unplaced-${mark.sectionId}-${index}`}>
              No mark placed for {section?.heading || "an unmatched section"}: {placementReasonText(mark.placement?.reason || "quote_not_found")}. Note: {note}
            </li>
          ) : null;
        })}
        {sectionNotes.map((item, index) => {
          const section = sections.find((candidate) => candidate.id === item.sectionId);
          const note = item.note?.[heat.toLowerCase()];
          return note ? (
            <li key={`${item.sectionId}-section-note-${index}`}>
              Editor note for {section?.heading || item.sectionId}: {note}
            </li>
          ) : null;
        })}
        {score !== null && <li>Overall score: {score} out of 100. {scoreLabel}.</li>}
      </ol>
    </article>
  );
}

function placementReasonText(reason) {
  if (reason === "outside_text_cap") return "the referenced text was outside the analyzed text limit";
  if (reason === "section_not_found") return "the resume section could not be identified";
  return "no sufficiently similar source text was found";
}
