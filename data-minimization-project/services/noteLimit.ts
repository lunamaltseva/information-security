export const MAX_NOTE = 10_000;

export const noteTooLong = (text: unknown): boolean => typeof text === "string" && text.length > MAX_NOTE;
