// Production Management stage machine (spec section 4.2).
// Ordered, no-skip pipeline. PLANNED is the implicit starting point (already "done"),
// COMPLETED is terminal.

const STAGES = [
  'PLANNED',
  'SCRIPTING',
  'STORYBOARDING',
  'KEY_ANIMATION',
  'IN_BETWEEN_ANIMATION',
  'COLORING',
  'COMPOSITING',
  'VOICE_RECORDING',
  'EDITING',
  'QUALITY_CONTROL',
  'DELIVERY_READY',
  'COMPLETED',
];

const isStage = (s) => STAGES.includes(s);
const indexOf = (s) => STAGES.indexOf(s);
const nextStage = (s) => STAGES[indexOf(s) + 1] || null;

module.exports = { STAGES, isStage, indexOf, nextStage };
