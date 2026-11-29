import type { Meta, StoryObj } from 'storybook-react-rsbuild';

import { Button } from './Button';

const meta: Meta<typeof Button> = { title: 'Button', component: Button };
export default meta;

export const Large: StoryObj<typeof Button> = { args: { size: 'lg', text: 'Buy' } };
