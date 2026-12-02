import type { Meta, StoryObj } from '@storybook/react-vite';
import { ImageIcon } from 'lucide-react';
import { Toggle } from '../components/ui/toggle';

const meta = {
  title: 'Components/Toggle',
  component: Toggle,
  args: { 'aria-label': 'Only works with images', defaultPressed: true },
} satisfies Meta<typeof Toggle>;

export default meta;
type Story = StoryObj<typeof meta>;

export const WithIcon: Story = {
  render: (args) => (
    <Toggle {...args}>
      <ImageIcon />
      Only works with images
    </Toggle>
  ),
};
export const Outline: Story = {
  args: { variant: 'outline' },
  render: (args) => <Toggle {...args}>Only works with images</Toggle>,
};
