import type { Meta, StoryObj } from '@storybook/react-vite';
import { Slider } from '../components/ui/slider';

const meta = {
  title: 'Components/Slider',
  component: Slider,
  args: { defaultValue: [1950], min: 1900, max: 2020, step: 10, 'aria-label': 'Decade' },
} satisfies Meta<typeof Slider>;

export default meta;
type Story = StoryObj<typeof meta>;

export const DecadeScrubber: Story = {
  render: (args) => <Slider className="max-w-sm" {...args} />,
};
