import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button } from '../components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../components/ui/collapsible';

const meta = {
  title: 'Components/Collapsible',
  component: Collapsible,
} satisfies Meta<typeof Collapsible>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => (
    <Collapsible className="max-w-sm space-y-2">
      <CollapsibleTrigger asChild>
        <Button variant="outline">Show data coverage</Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="text-sm text-muted-foreground">
        12 of 14 facts have a source; 2 are marked unknown.
      </CollapsibleContent>
    </Collapsible>
  ),
};
