import { Button } from '../ui/button';
import { Calendar, Settings, Plus, Users, Mail, Bot } from 'lucide-react';
import { NotificationBell } from '../notifications/NotificationBell';

export function Sidebar() {
  return (
    <div className="w-60 border-r border-border p-4 flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold">ScholarCal</h1>
        <NotificationBell />
      </div>

      <Button className="w-full justify-start gap-2">
        <Plus className="h-4 w-4" />
        New Event
      </Button>

      <nav className="space-y-1">
        <Button variant="ghost" className="w-full justify-start gap-2">
          <Calendar className="h-4 w-4" />
          Calendar
        </Button>
        <Button variant="ghost" className="w-full justify-start gap-2">
          <Mail className="h-4 w-4" />
          Inbox
        </Button>
        <Button variant="ghost" className="w-full justify-start gap-2">
          <Users className="h-4 w-4" />
          Contacts
        </Button>
        <Button variant="ghost" className="w-full justify-start gap-2">
          <Bot className="h-4 w-4" />
          AI Agent
        </Button>
        <Button variant="ghost" className="w-full justify-start gap-2">
          <Settings className="h-4 w-4" />
          Settings
        </Button>
      </nav>
    </div>
  );
} 