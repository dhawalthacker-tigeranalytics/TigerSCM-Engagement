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
    optionA: 'Attend 6 hours of meetings every day but never prepare presentations again.',
    optionB: 'Never attend another meeting but prepare 3 presentations every week.',
  },
  {
    roundNumber: 2,
    title: 'The Client Conundrum',
    questionText: 'Would you rather:',
    optionA: 'Have crystal-clear requirements, but the client changes them every week.',
    optionB: 'Have requirements that never change, but the client gives absolutely no clarity.',
  },
  {
    roundNumber: 3,
    title: 'Work-Life Balance',
    questionText: 'Would you rather:',
    optionA: 'Work permanently from home but remain available for calls until 10 PM.',
    optionB: 'Work from office every day but have a strict 5 PM logout.',
  },
  {
    roundNumber: 4,
    title: 'The Data Dilemma',
    questionText: 'Would you rather:',
    optionA: 'Have a perfect dashboard with 100% accurate data that absolutely nobody uses.',
    optionB: 'Have a hugely popular dashboard with one small data discrepancy that you can never find.',
  },
  {
    roundNumber: 5,
    title: 'Career Superpower',
    questionText: 'Would you rather:',
    optionA: 'Become the go-to expert in one technology/domain but work on the same project type for five years.',
    optionB: 'Get a new project every three months but have to start from scratch every time.',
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
