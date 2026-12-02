import type { Meta, StoryObj } from '@storybook/react-vite';
import { Reasoning, ReasoningContent, ReasoningTrigger } from '../components/ai-elements/reasoning';

const meta = {
  title: 'AI Elements/Reasoning',
  component: Reasoning,
} satisfies Meta<typeof Reasoning>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Finished: Story = {
  render: () => (
    <Reasoning className="max-w-xl" duration={4} defaultOpen>
      <ReasoningTrigger />
      <ReasoningContent>
        {
          'Looked up both subjects, then compared the attributes that have a source. Two values are unknown.'
        }
      </ReasoningContent>
    </Reasoning>
  ),
};

export const Streaming: Story = {
  render: () => (
    <Reasoning className="max-w-xl" isStreaming defaultOpen>
      <ReasoningTrigger />
      <ReasoningContent>{'Checking which metrics are reportable…'}</ReasoningContent>
    </Reasoning>
  ),
};
