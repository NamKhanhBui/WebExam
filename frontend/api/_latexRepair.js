/**
 * Repairs LaTeX commands corrupted when an LLM emits single-backslash JSON escape sequences
 * like "\frac" (decoded by JSON.parse as form-feed \x0C + "rac"), "\begin" (\x08 + "egin"),
 * "\text" (\t + "ext"), "\right" (\r + "ight"), or "\neq" (\n + "eq" inside math).
 */
export function repairJsonEscapedLatex(input) {
  if (input === null || input === undefined) return "";
  let s = String(input);
  if (!s) return "";

  // \f (form-feed \x0C) and \b (backspace \x08) never occur in normal Vietnamese exam text
  s = s.replace(/\f([a-zA-Z]+)/g, "\\f$1");
  s = s.replace(/\x08([a-zA-Z]+)/g, "\\b$1");

  // \t followed by common LaTeX t-commands (e.g. \text, \tan, \theta, \times, \to, \tau, \triangle, \tfrac)
  s = s.replace(
    /\t(ext|an|heta|imes|o|au|riangle|ilde|frac|extstyle|op|herefore)(?![a-zA-Z])/g,
    "\\t$1"
  );

  // Standalone \r (not \r\n) followed by common LaTeX r-commands (e.g. \right, \rho, \rangle, \rightarrow)
  s = s.replace(
    /\r(ight|ho|angle|ceil|floor|ightarrow|ightleftharpoons)(?![a-zA-Z])/g,
    "\\r$1"
  );

  // Inside $...$ or $$...$$ math spans, \n followed by eq/abla/ot/u/exists/ewline -> \neq, \nabla, \not, \nu...
  s = s.replace(/(\$\$[\s\S]+?\$\$|\$[^$]+?\$)/g, (mathSpan) =>
    mathSpan.replace(/\n(eq|abla|ot|u|exists|ewline)(?![a-zA-Z])/g, "\\n$1")
  );

  return s;
}
