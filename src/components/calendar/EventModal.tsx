import { MapPin, Bell, Tag, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { useState } from "react";
import type { Event } from "@/types/calendar";

interface EventModalProps {
  event: Event | null;
  onClose: () => void;
  onUpdate: (event: Event) => void;
  onDelete: (eventId: string) => void;
}

export function EventModal({ event, onClose, onUpdate, onDelete }: EventModalProps) {
  if (!event) return null;

  const [formData, setFormData] = useState<Event>(event);
  const [isEditing, setIsEditing] = useState(false);

  const handleUpdate = () => {
    onUpdate(formData);
    setIsEditing(false);
  };

  const handleDelete = () => {
    onDelete(event.id.toString());
    onClose();
  };

  return (
    <Dialog open={!!event} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-[500px]">
        <DialogHeader className="flex flex-row items-center justify-between">
          <DialogTitle>{isEditing ? "Edit Event" : "Event Details"}</DialogTitle>
          <div className="flex gap-2">
            {!isEditing && (
              <Button variant="outline" onClick={() => setIsEditing(true)}>
                Edit
              </Button>
            )}
            <Button variant="destructive" size="icon" onClick={handleDelete}>
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        </DialogHeader>
        <div className="space-y-6 py-4">
          <div className="space-y-2">
            <Label>Title</Label>
            <Input
              value={formData.title}
              onChange={(e) => setFormData({ ...formData, title: e.target.value })}
              disabled={!isEditing}
            />
          </div>
          
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Date</Label>
              <Input
                type="date"
                value={formData.startTime.toISOString().split('T')[0]}
                onChange={(e) => setFormData({ ...formData, startTime: new Date(e.target.value) })}
                disabled={!isEditing}
              />
            </div>
            <div className="space-y-2">
              <Label>Time</Label>
              <Input
                value={formData.startTime.toISOString().split('T')[0]}
                onChange={(e) => setFormData({ ...formData, startTime: new Date(e.target.value) })}
                disabled={!isEditing}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label className="flex items-center gap-2">
              <MapPin className="h-4 w-4" /> Location
            </Label>
            <Input
              value={formData.location || ''}
              onChange={(e) => setFormData({ ...formData, location: e.target.value })}
              disabled={!isEditing}
            />
          </div>

          <div className="space-y-2">
            <Label>Description</Label>
            <Textarea
              value={formData.description || ''}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              disabled={!isEditing}
            />
          </div>

          <div className="space-y-2">
            <Label>Category</Label>
            <Select
              value={formData.type}
              onValueChange={(value) => setFormData({ ...formData, type: value as 'work' | 'personal' | 'call' })}
              disabled={!isEditing}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="work">Work</SelectItem>
                <SelectItem value="personal">Personal</SelectItem>
                <SelectItem value="call">Call</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <Bell className="h-4 w-4" />
              <Label>Enable Reminder</Label>
            </div>
            <Switch
              checked={formData.reminder}
              onCheckedChange={(checked) => setFormData({ ...formData, reminder: checked })}
              disabled={!isEditing}
            />
          </div>

          <div className="space-y-2">
            <Label className="flex items-center gap-2">
              <Tag className="h-4 w-4" /> Tags
            </Label>
            <div className="flex flex-wrap gap-2">
              {formData.tags?.map((tag: string) => (
                <span key={tag} className="bg-secondary text-secondary-foreground px-2 py-1 rounded-full text-sm">
                  {tag}
                </span>
              ))}
            </div>
          </div>

          {isEditing && (
            <div className="flex justify-end space-x-2">
              <Button variant="outline" onClick={() => setIsEditing(false)}>
                Cancel
              </Button>
              <Button onClick={handleUpdate}>Save Changes</Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}