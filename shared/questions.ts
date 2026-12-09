export interface SeedQuestion {
  roundNumber: number;
  title: string;
  questionText: string;
  optionA: string;
  optionB: string;
}

export const GAME_TITLE = 'Would You Rather – The Office Edition';
export const GAME_SUBTITLE = 'Because every workplace decision comes with a catch!';

export const OFFICE_EDITION_QUESTIONS: readonly SeedQuestion[] = [
  {
    roundNumber: 1,
    title: 'The Meeting Dilemma',
    questionText: 'Would you rather:',
    optionA: 'Attend 6 hours of meetings every day, but never have to prepare a presentation.',
    optionB: 'Never attend a meeting again, but prepare 3 presentations every week.',
  },
  {
    roundNumber: 2,
    title: 'The Work-Life Balance Trap',
    questionText: 'Would you rather:',
    optionA: 'Work permanently from home, but be available for calls until 11 PM.',
    optionB: 'Work from office every day, but have a strict 5 PM logout.',
  },
  {
    roundNumber: 3,
    title: 'The Communication Catastrophe',
    questionText: 'Would you rather:',
    optionA: 'Hit "Reply All" to the whole company',
    optionB: 'Send a private voice note meant for a friend straight to your manager?',
  },
  {
    roundNumber: 4,
    title: 'The Client Conundrum',
    questionText: 'Would you rather:',
    optionA: 'Have a client who gives you crystal-clear requirements but changes them every week.',
    optionB: 'Have a client who never changes requirements but gives you absolutely no clarity.',
  },
  {
    roundNumber: 5,
    title: 'The Career Superpower',
    questionText: 'Would you rather:',
    optionA: 'Become the go-to expert in one technology or domain, but work on the same type of project for 7-10 years.',
    optionB: 'Work on a completely new domain every 6-12 months, but always start from scratch.',
  },
  {
    roundNumber: 6,
    title: 'The Formatting Nightmare',
    questionText: 'Would you rather:',
    optionA: 'Fix alignment on a 100-slide deck',
    optionB: 'Debug a 20-tab Excel model full of #REF! errors',
  },
  {
    roundNumber: 7,
    title: 'The Shortcut Curse',
    questionText: 'Would you rather:',
    optionA: 'Never use Ctrl+Z again',
    optionB: 'Never use Ctrl+C / Ctrl+V again',
  },
  {
    roundNumber: 8,
    title: 'The Pitch Meltdown',
    questionText: 'Would you rather:',
    optionA: "Realize mid-pitch you're presenting v4 instead of v7_FINAL",
    optionB: 'Have PowerPoint crash 10 minutes before a pitch (AutoSave off)',
  },
] as const;

export function calculatePercentages(optionACount: number, optionBCount: number): {
  totalVotes: number;
  optionAPercent: number;
  optionBPercent: number;
} {
  const totalVotes = optionACount + optionBCount;
  if (totalVotes === 0) {
    return { totalVotes: 0, optionAPercent: 0, optionBPercent: 0 };
  }
  const optionAPercent = Math.round((optionACount / totalVotes) * 100);
  const optionBPercent = 100 - optionAPercent;
  return { totalVotes, optionAPercent, optionBPercent };
}
