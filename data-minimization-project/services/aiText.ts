const MIN_SENTENCE_WORDS = 4;

export const TEXT_WORD_TARGET = 500;

export const TEXT_WORD_MINIMUM = 100;

export const MAX_CHARACTERS = 4_000;

export const NARRATIVE_FIELDS = [
  "projectMission",
  "projectFutureVision",
  "targetImpact",
  "targetNeeds",
  "smartGoal",
  "achievementSteps",
  "plannedActivities",
  "potentialRisks",
  "targetGroup",
  "targetCollaboration",
  "activityGoalAlignment",
  "continuationReasoning",
  "expertiseAndGrowth",
  "projectStandards",
  "monitoringTools",
  "evaluationTools",
  "staffResponsibilities",
  "applicantComments",
  "otherGrantsSummary",
  "projectSummary",
] as const;

export type NarrativeField = (typeof NARRATIVE_FIELDS)[number];

export interface AiText {
  text: string;
  words: number;
  characters: number;
  fields: string[];
  tooShort: boolean;
}

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

export function splitSentences(raw: string): string[] {
  return raw
    .replace(/\s+/g, (m) => (m.includes("\n") ? "\n" : " "))
    .split(/\n+|(?<=[.!?])\s+/)
    .map((s) => s.replace(/^[\s•\-*•\d.)]+/, "").trim())
    .filter((s) => countWords(s) >= MIN_SENTENCE_WORDS);
}

export type TextSource = Partial<Record<NarrativeField, string | null>>;

function terminate(sentence: string): string {
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

export function buildAiText(
  source: TextSource | Record<string, string | null | undefined>,
  target: number = TEXT_WORD_TARGET,
  maxCharacters: number = MAX_CHARACTERS,
  order: readonly string[] = NARRATIVE_FIELDS,
): AiText {
  const read = source as Record<string, string | null | undefined>;
  const queues = order
    .map((field) => ({ field, sentences: splitSentences(read[field] ?? "") }))
    .filter((q) => q.sentences.length > 0);

  const taken = new Map<string, string[]>();
  let words = 0;
  let characters = 0;
  let cursor = 0;

  for (let drawnThisPass = 1; drawnThisPass > 0 && words < target; cursor += 1) {
    drawnThisPass = 0;
    for (const { field, sentences } of queues) {
      if (words >= target) break;
      const sentence = sentences[cursor];
      if (sentence === undefined) continue;

      const candidate = terminate(sentence);
      if (characters + candidate.length + 1 > maxCharacters) continue;

      const list = taken.get(field) ?? [];
      list.push(candidate);
      taken.set(field, list);
      words += countWords(candidate);
      characters += candidate.length + 1;
      drawnThisPass += 1;
    }
  }

  const parts: string[] = [];
  const fields: string[] = [];
  for (const field of order) {
    const sentences = taken.get(field);
    if (!sentences) continue;
    parts.push(sentences.join(" "));
    fields.push(field);
  }

  const text = parts.join("\n");
  const actualWords = countWords(text);

  return {
    text,
    words: actualWords,
    characters: text.length,
    fields,
    tooShort: actualWords < TEXT_WORD_MINIMUM,
  };
}
