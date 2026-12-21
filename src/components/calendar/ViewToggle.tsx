"use client";

import { Button } from "@/components/ui/button";
import { Calendar as CalendarIcon, Clock, Menu } from "lucide-react";

type ViewType = "month" | "week" | "day";

interface ViewToggleProps {
  currentView: ViewType;
  onViewChange: (view: ViewType) => void;
}

export function ViewToggle({ currentView, onViewChange }: ViewToggleProps) {
  return (
    <div className="flex gap-2 mb-4">
      <Button
        variant={currentView === "month" ? "default" : "outline"}
        size="sm"
        onClick={() => onViewChange("month")}
      >
        <CalendarIcon className="h-4 w-4 mr-2" />
        Month
      </Button>
      <Button
        variant={currentView === "week" ? "default" : "outline"}
        size="sm"
        onClick={() => onViewChange("week")}
      >
        <Menu className="h-4 w-4 mr-2" />
        Week
      </Button>
      <Button
        variant={currentView === "day" ? "default" : "outline"}
        size="sm"
        onClick={() => onViewChange("day")}
      >
        <Clock className="h-4 w-4 mr-2" />
        Day
      </Button>
    </div>
  );
}