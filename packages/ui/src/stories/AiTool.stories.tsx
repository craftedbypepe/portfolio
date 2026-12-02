import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  Tool,
  ToolContent,
  ToolHeader,
  ToolInput,
  ToolOutput,
} from '../components/ai-elements/tool';

const meta = {
  title: 'AI Elements/Tool',
  component: Tool,
} satisfies Meta<typeof Tool>;

export default meta;
type Story = StoryObj<typeof meta>;

export const CompletedToolCall: Story = {
  render: () => (
    <Tool defaultOpen className="max-w-xl">
      <ToolHeader title="lookupEntity" type="tool-lookupEntity" state="output-available" />
      <ToolContent>
        <ToolInput input={{ query: 'Bauhaus', kind: 'movement' }} />
        <ToolOutput
          output={{ id: 'sample-001', label: 'Sample movement', sources: 2 }}
          errorText={undefined}
        />
      </ToolContent>
    </Tool>
  ),
};
