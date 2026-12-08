export const makeId = () => `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
