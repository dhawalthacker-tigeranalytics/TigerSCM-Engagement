import s1a from '../assets/images/scenarios/scenario_1_a.jpg';
import s1b from '../assets/images/scenarios/scenario_1_b.jpg';
import s2a from '../assets/images/scenarios/scenario_2_a.jpg';
import s2b from '../assets/images/scenarios/scenario_2_b.jpg';
import s3a from '../assets/images/scenarios/scenario_3_a.jpg';
import s3b from '../assets/images/scenarios/scenario_3_b.jpg';
import s4a from '../assets/images/scenarios/scenario_4_a.jpg';
import s4b from '../assets/images/scenarios/scenario_4_b.jpg';
import s5a from '../assets/images/scenarios/scenario_5_a.jpg';
import s5b from '../assets/images/scenarios/scenario_5_b.jpg';
import s6a from '../assets/images/scenarios/scenario_6_a.jpg';
import s6b from '../assets/images/scenarios/scenario_6_b.jpg';
import s7a from '../assets/images/scenarios/scenario_7_a.jpg';
import s7b from '../assets/images/scenarios/scenario_7_b.jpg';
import s8a from '../assets/images/scenarios/scenario_8_a.jpg';
import s8b from '../assets/images/scenarios/scenario_8_b.jpg';

export interface ScenarioImagePair {
  optionA: string;
  optionB: string;
  altA: string;
  altB: string;
}

export const SCENARIO_IMAGES: Record<number, ScenarioImagePair> = {
  1: {
    optionA: s1a,
    optionB: s1b,
    altA: 'Laptop screen filled with a large video call grid of meeting participants',
    altB: 'Presenter rehearsing charts on a laptop beside a presentation board',
  },
  2: {
    optionA: s2a,
    optionB: s2b,
    altA: 'Person on a late-night home video call with a desk clock showing 10:52 PM',
    altB: 'Bright daylight open office floor with rows of desk monitors',
  },
  3: {
    optionA: s3a,
    optionB: s3b,
    altA: 'Shocked employee looking at laptop showing an email sent to all 12,500 employees',
    altB: 'Stressed employee holding phone after sending a voice note to her managing partner',
  },
  4: {
    optionA: s4a,
    optionB: s4b,
    altA: 'Frustrated consultant gesturing in front of changing sticky notes and laptop',
    altB: 'Thoughtful consultant staring intently at a cryptic project board on screen',
  },
  5: {
    optionA: s5a,
    optionB: s5b,
    altA: 'Smiling specialist working confidently at a clean laptop workstation',
    altB: 'Team gathered around a wall covered in new domain brainstorming sticky notes',
  },
  6: {
    optionA: s6a,
    optionB: s6b,
    altA: 'Exhausted employee aligning slide layouts across dual monitors late at night',
    altB: 'Stressed analyst staring at a dual-monitor spreadsheet filled with red #REF! errors',
  },
  7: {
    optionA: s7a,
    optionB: s7b,
    altA: 'Monitor with sticky notes reading CTRL+Z DISABLED - NO UNDO over a spreadsheet dialog',
    altB: 'Employee typing manually next to printed pages and a sign reading COPY-PASTE DISABLED',
  },
  8: {
    optionA: s8a,
    optionB: s8b,
    altA: 'Presenter realizing the conference room screen shows an outdated draft presentation',
    altB: 'Panicked teammates staring at a crashed presentation screen 10 minutes before a pitch',
  },
};
