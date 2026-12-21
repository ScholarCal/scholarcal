'use client';

import { useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Calendar as CalendarIcon, Clock, MapPin, Tag } from 'lucide-react';

interface EventDialogProps {
  isOpen: boolean;
  onClose: () => void;
  defaultDate?: Date | null;
  onSave: (eventData: any) => Promise<void>;
}

export function EventDialog({ isOpen, onClose, defaultDate, onSave }: EventDialogProps) {
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const formData = new FormData(form);
    
    const date = formData.get('date') as string;
    const time = formData.get('time') as string;
    
    // Combine date and time into a single Date object
    const startDate = new Date(`${date}T${time}`);
    // Set end date to 1 hour after start date by default
    const endDate = new Date(startDate);
    endDate.setHours(endDate.getHours() + 1);
    
    const eventData = {
      title: formData.get('title'),
      startDate: startDate.toISOString(),
      endDate: endDate.toISOString(),
      location: formData.get('location'),
      description: formData.get('description'),
      category: formData.get('category'),
      color: formData.get('category') === 'work' ? '#4338ca' : 
             formData.get('category') === 'personal' ? '#0891b2' : 
             formData.get('category') === 'family' ? '#be185d' : '#71717a',
      isRecurring: formData.get('isRecurring') === 'on',
      tags: formData.get('tags') ? (formData.get('tags') as string).split(',').map(tag => tag.trim()) : []
    };

    await onSave(eventData);
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>Create New Event</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="title">Title</Label>
            <Input
              id="title"
              name="title"
              placeholder="Event title"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="date">Date</Label>
              <div className="relative">
                <Input
                  id="date"
                  name="date"
                  type="date"
                  defaultValue={defaultDate?.toISOString().split('T')[0]}
                  required
                />
                <CalendarIcon className="absolute right-3 top-2.5 h-4 w-4 text-muted-foreground" />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="time">Time</Label>
              <div className="relative">
                <Input
                  id="time"
                  name="time"
                  type="time"
                  defaultValue={defaultDate?.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}
                  required
                />
                <Clock className="absolute right-3 top-2.5 h-4 w-4 text-muted-foreground" />
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="location">Location</Label>
            <div className="relative">
              <Input
                id="location"
                name="location"
                placeholder="Add location"
              />
              <MapPin className="absolute right-3 top-2.5 h-4 w-4 text-muted-foreground" />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="description">Description</Label>
            <Textarea
              id="description"
              name="description"
              placeholder="Add description"
              className="resize-none"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="category">Category</Label>
            <Select name="category" defaultValue="work">
              <SelectTrigger>
                <SelectValue placeholder="Select category" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="work">Work</SelectItem>
                <SelectItem value="personal">Personal</SelectItem>
                <SelectItem value="family">Family</SelectItem>
                <SelectItem value="other">Other</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <Label htmlFor="isRecurring">Recurring Event</Label>
              <Switch id="isRecurring" name="isRecurring" />
            </div>
          </div>

          <div className="flex justify-end space-x-2 pt-4">
            <Button variant="outline" type="button" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">
              Create Event
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}