const HEATS = ["Mild", "Medium", "Savage"];

export default function HeatPicker({ value, onChange, dark = false }) {
  return (
    <fieldset className={`heat-fieldset${dark ? " heat-fieldset-dark" : ""}`}>
      <legend>{dark ? "Roast heat" : "How hard should the editor press?"}</legend>
      <div className="heat-options" role="group" aria-label="Roast intensity">
        {HEATS.map((heat) => (
          <button
            type="button"
            className={`heat-button${value === heat ? " is-selected" : ""}`}
            aria-pressed={value === heat}
            key={heat}
            onClick={() => onChange(heat)}
          >
            {heat}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
