import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button } from '../components/ui/button';
import { ButtonGroup } from '../components/ui/button-group';

const meta = {
  title: 'Components/Button group',
  component: ButtonGroup,
} satisfies Meta<typeof ButtonGroup>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => (
    <ButtonGroup>
      <Button variant="outline">Gallery</Button>
      <Button variant="outline">Timeline</Button>
      <Button variant="outline">Graph</Button>
    </ButtonGroup>
  ),
};
