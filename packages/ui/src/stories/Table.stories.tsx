import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';

const meta = {
  title: 'Components/Table',
  component: Table,
} satisfies Meta<typeof Table>;

export default meta;
type Story = StoryObj<typeof meta>;

const rows = [
  { pos: 1, work: 'Sample chair', year: '1925' },
  { pos: 2, work: 'Sample stool', year: '1954' },
  { pos: 3, work: 'Sample lamp', year: '1924' },
];

export const SimpleTable: Story = {
  render: () => (
    <Table className="max-w-sm">
      <TableCaption>Sample data</TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead>Pos</TableHead>
          <TableHead>Work</TableHead>
          <TableHead className="text-right">Year</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.pos}>
            <TableCell>{row.pos}</TableCell>
            <TableCell>{row.work}</TableCell>
            <TableCell className="text-right font-mono">{row.year}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  ),
};
