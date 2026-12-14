// Tests of the pre-2026-12-14 pipeline import this first: it switches the
// costly steps back on (judges, end frames, critic rounds, retakes, high
// effort, previs), so those tests keep checking the old behaviour, which
// stays in the code behind its flags.
process.env.STUDIO_AI_JUDGES = "on";
process.env.STUDIO_END_FRAMES = "on";
process.env.STUDIO_WRITERS_ROOM = "full";
process.env.STUDIO_AUTO_RETAKES = "on";
process.env.STUDIO_PREVIS = "on";
process.env.CLAUDE_THINKING_EFFORT = "high";
export {};
