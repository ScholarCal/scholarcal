import Link from 'next/link';
import { Button } from '../ui/button';
import { Calendar, Settings, Plus } from 'lucide-react';

export function Sidebar() {
  return (
    <div className="w-64 border-r border-border p-4 flex flex-col gap-4">
      <div className="flex items-center gap-2 mb-4">
        <Calendar className="h-6 w-6" />
        <h1 className="text-xl font-bold">ScholarCal</h1>
      </div>

      <Button className="w-full justify-start gap-2" asChild>
        <Link href="/new-event">
          <Plus className="h-4 w-4" />
          New Event
        </Link>
      </Button>

      <div className="space-y-1">
        <Button variant="ghost" className="w-full justify-start gap-2" asChild>
          <Link href="/">
            <Calendar className="h-4 w-4" />
            Calendar
          </Link>
        </Button>
        <Button variant="ghost" className="w-full justify-start gap-2" asChild>
          <Link href="/settings">
            <Settings className="h-4 w-4" />
            Settings
          </Link>
        </Button>
      </div>
    </div>
  );
}