import { Button } from './ui/button'
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react'
import { Plus } from 'lucide-react'

interface CalendarHeaderProps {
  currentView: 'month' | 'week' | 'day'
  onViewChange: (view: 'month' | 'week' | 'day') => void
  currentDate: Date
  onDateChange: (date: Date) => void
}

export function CalendarHeader({ 
  currentView, 
  onViewChange, 
  currentDate, 
  onDateChange
}: CalendarHeaderProps) {
  const handlePrevious = () => {
    const newDate = new Date(currentDate)
    if (currentView === 'month') {
      newDate.setMonth(newDate.getMonth() - 1)
    } else if (currentView === 'week') {
      newDate.setDate(newDate.getDate() - 7)
    } else {
      newDate.setDate(newDate.getDate() - 1)
    }
    onDateChange(newDate)
  }

  const handleNext = () => {
    const newDate = new Date(currentDate)
    if (currentView === 'month') {
      newDate.setMonth(newDate.getMonth() + 1)
    } else if (currentView === 'week') {
      newDate.setDate(newDate.getDate() + 7)
    } else {
      newDate.setDate(newDate.getDate() + 1)
    }
    onDateChange(newDate)
  }

  const formatDate = () => {
    if (currentView === 'month') {
      return currentDate.toLocaleDateString(undefined, { 
        month: 'long',
        year: 'numeric'
      })
    } else if (currentView === 'week') {
      const startOfWeek = new Date(currentDate)
      startOfWeek.setDate(currentDate.getDate() - currentDate.getDay())
      const endOfWeek = new Date(startOfWeek)
      endOfWeek.setDate(startOfWeek.getDate() + 6)

      return `${startOfWeek.toLocaleDateString()} - ${endOfWeek.toLocaleDateString()}`
    } else {
      return currentDate.toLocaleDateString(undefined, {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric'
      })
    }
  }

  return (
    <div className="flex justify-between items-center p-4 border-b">
      <div className="flex gap-2">
        <Button
          variant={currentView === 'month' ? 'default' : 'ghost'}
          onClick={() => onViewChange('month')}
        >
          Month
        </Button>
        <Button
          variant={currentView === 'week' ? 'default' : 'ghost'}
          onClick={() => onViewChange('week')}
        >
          Week
        </Button>
        <Button
          variant={currentView === 'day' ? 'default' : 'ghost'}
          onClick={() => onViewChange('day')}
        >
          Day
        </Button>
      </div>
      
      <div className="flex items-center gap-4">
        <div className="flex gap-2">
          <Button variant="ghost" size="icon" onClick={handlePrevious}>
            <ChevronLeftIcon className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" onClick={handleNext}>
            <ChevronRightIcon className="h-4 w-4" />
          </Button>
        </div>
        <h2 className="text-lg font-semibold min-w-[200px] text-center">
          {formatDate()}
        </h2>
      </div>
    </div>
  )
} 