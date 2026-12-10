import { useState } from "react";
import {
  composePrompt,
  NEGATIVE_EXAMPLES,
  PROMPT_FIELDS,
  promptCompleteness,
  type PromptParts,
} from "../lib/promptGuide";
import { useStudio } from "../state/store";
import { WithHelp } from "./HelpPin";

export function PromptGuide() {
  const parts = useStudio((s) => s.promptParts);
  const guideOpen = useStudio((s) => s.promptGuideOpen);
  const prompt = useStudio((s) => s.prompt);
  const negativePrompt = useStudio((s) => s.negativePrompt);
  const promptHistory = useStudio((s) => s.promptHistory);

  const setPromptPart = useStudio((s) => s.setPromptPart);
  const setPromptGuideOpen = useStudio((s) => s.setPromptGuideOpen);
  const applyComposedPrompt = useStudio((s) => s.applyComposedPrompt);
  const setPrompt = useStudio((s) => s.setPrompt);
  const setNegativePrompt = useStudio((s) => s.setNegativePrompt);
  const applyPromptHistory = useStudio((s) => s.applyPromptHistory);

  const [openExamples, setOpenExamples] = useState<
    Partial<Record<keyof PromptParts, boolean>>
  >({});
  const [negExamplesOpen, setNegExamplesOpen] = useState(false);

  const { score, missing } = promptCompleteness(parts);
  const preview = composePrompt(parts);

  const toggleExamples = (key: keyof PromptParts) => {
    setOpenExamples((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="prompt-guide">
      <div className="prompt-guide__head">
        <button
          type="button"
          className="btn"
          onClick={() => setPromptGuideOpen(!guideOpen)}
        >
          {guideOpen ? "Masquer le guide" : "Guide de prompt"}
        </button>
        <span className="meta">Qualité du brief {score}%</span>
      </div>

      {guideOpen ? (
        <div className="prompt-guide__body">
          <p className="guide">
            Remplissez les champs — le prompt se construit automatiquement. Le{" "}
            <strong>Sujet</strong>, le <strong>Style</strong> et l’
            <strong>Éclairage</strong> sont les plus importants.
          </p>
          {missing.length > 0 ? (
            <p className="guide guide--warn">
              Manque encore : {missing.join(", ")}
            </p>
          ) : (
            <p className="guide">Brief solide — vous pouvez générer.</p>
          )}

          <div className="prompt-fields">
            {PROMPT_FIELDS.map((field) => {
              const examplesOpen = Boolean(openExamples[field.key]);
              return (
                <div className="field" key={field.key}>
                  <label htmlFor={`pf-${field.key}`}>
                    {field.label}
                    <span className="field-hint"> — {field.hint}</span>
                  </label>
                  <input
                    id={`pf-${field.key}`}
                    value={parts[field.key]}
                    onChange={(e) => setPromptPart(field.key, e.target.value)}
                    placeholder={field.placeholder}
                  />
                  <div className="examples-fold examples-fold--field">
                    <button
                      type="button"
                      className="examples-fold__toggle"
                      aria-expanded={examplesOpen}
                      onClick={() => toggleExamples(field.key)}
                    >
                      <span>
                        {examplesOpen ? "▾" : "▸"} Exemples
                      </span>
                      <span className="meta">{field.examples.length}</span>
                    </button>
                    {examplesOpen ? (
                      <div className="examples-fold__list">
                        {field.examples.map((ex) => (
                          <button
                            key={ex}
                            type="button"
                            className="history-item"
                            onClick={() => {
                              setPromptPart(field.key, ex);
                              setOpenExamples((prev) => ({
                                ...prev,
                                [field.key]: false,
                              }));
                            }}
                          >
                            {ex}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="field">
            <label>Prompt composé (aperçu)</label>
            <textarea readOnly value={preview} rows={3} />
          </div>
          <WithHelp help="Copie le prompt composé dans le champ libre ci-dessous.">
            <button
              type="button"
              className="btn btn-primary"
              style={{ width: "100%" }}
              onClick={applyComposedPrompt}
              disabled={!preview.trim()}
            >
              Utiliser ce prompt
            </button>
          </WithHelp>
        </div>
      ) : null}

      <div className="field" style={{ marginTop: 10 }}>
        <label htmlFor="prompt">Prompt libre</label>
        <textarea
          id="prompt"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Ou écrivez librement… (Ctrl+Entrée pour générer)"
        />
      </div>

      <div className="field">
        <label htmlFor="neg">Négatif (à éviter)</label>
        <input
          id="neg"
          value={negativePrompt}
          onChange={(e) => setNegativePrompt(e.target.value)}
          placeholder="flou, filigrane…"
        />
        <div className="examples-fold examples-fold--field">
          <button
            type="button"
            className="examples-fold__toggle"
            aria-expanded={negExamplesOpen}
            onClick={() => setNegExamplesOpen((v) => !v)}
          >
            <span>{negExamplesOpen ? "▾" : "▸"} Exemples</span>
            <span className="meta">{NEGATIVE_EXAMPLES.length}</span>
          </button>
          {negExamplesOpen ? (
            <div className="examples-fold__list">
              {NEGATIVE_EXAMPLES.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  className="history-item"
                  onClick={() => {
                    setNegativePrompt(ex);
                    setNegExamplesOpen(false);
                  }}
                >
                  {ex}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {promptHistory.length > 0 ? (
        <div className="field">
          <label>Historique des prompts</label>
          <div className="history-list">
            {promptHistory.map((item, i) => (
              <button
                key={`${item}-${i}`}
                type="button"
                className="history-item"
                onClick={() => applyPromptHistory(item)}
                title={item}
              >
                {item.length > 80 ? `${item.slice(0, 77)}…` : item}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
