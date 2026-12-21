'use client';

import { useEffect, useState, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { BookOpen, Plus, Trash2, Archive, Flame } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { cn } from '@/lib/utils';

type Course = {
  id: string;
  name: string;
  weight: number;
  color: string;
  archived: boolean;
  created_at: string;
};

type Session = {
  id: string;
  course_id: string;
  duration_minutes: number;
  notes: string | null;
  logged_at: string;
  source: string;
  study_courses?: { name: string; color: string };
};

type CourseStat = {
  courseId: string;
  courseName: string;
  weight: number;
  totalMinutes: number;
  sessionCount: number;
  averageMinutes: number;
  weightedContribution: number;
};

type Report = {
  courseStats: CourseStat[];
  totalWeightedScore: number;
  engagementLevel: 'High' | 'Medium' | 'Low';
  totalMinutes: number;
  totalSessions: number;
};

type TrendEntry = {
  weekStart: string;
  totalMinutes: number;
};

export default function StudyPage() {
  const [courses, setCourses] = useState<Course[]>([]);
  const [report, setReport] = useState<Report | null>(null);
  const [streak, setStreak] = useState(0);
  const [trend, setTrend] = useState<TrendEntry[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [window, setWindow] = useState<'7d' | '30d' | 'semester'>('30d');
  const [loading, setLoading] = useState(true);

  // New course form
  const [newName, setNewName] = useState('');
  const [newWeight, setNewWeight] = useState('0.2');
  const [newColor, setNewColor] = useState('#6366f1');
  const [creating, setCreating] = useState(false);

  // Log session form
  const [logCourseId, setLogCourseId] = useState('');
  const [logMinutes, setLogMinutes] = useState('');
  const [logNotes, setLogNotes] = useState('');
  const [logging, setLogging] = useState(false);

  const loadReport = useCallback(async () => {
    try {
      const res = await fetch(`/api/study/report?window=${window}`, { credentials: 'include' });
      if (res.ok) {
        const data = await res.json();
        setReport(data.report);
        setStreak(data.streak);
        setTrend(data.trend);
      }
    } catch { /* ignore */ }
  }, [window]);

  const loadCourses = async () => {
    try {
      const res = await fetch('/api/study/courses', { credentials: 'include' });
      if (res.ok) {
        const data = await res.json();
        setCourses(data.courses ?? []);
      }
    } catch { /* ignore */ }
  };

  const loadSessions = async () => {
    try {
      const res = await fetch('/api/study/sessions?limit=50', { credentials: 'include' });
      if (res.ok) {
        const data = await res.json();
        setSessions(data.sessions ?? []);
      }
    } catch { /* ignore */ }
  };

  useEffect(() => {
    Promise.all([loadReport(), loadCourses(), loadSessions()]).finally(() => setLoading(false));
  }, [loadReport]);

  useEffect(() => {
    loadReport();
  }, [window, loadReport]);

  const handleCreateCourse = async () => {
    if (!newName.trim()) return;
    setCreating(true);
    try {
      const res = await fetch('/api/study/courses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ name: newName.trim(), weight: parseFloat(newWeight), color: newColor }),
      });
      if (res.ok) {
        setNewName('');
        setNewWeight('0.2');
        await loadCourses();
        await loadReport();
      }
    } catch { /* ignore */ } finally {
      setCreating(false);
    }
  };

  const handleArchiveCourse = async (id: string) => {
    await fetch(`/api/study/courses/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ archived: true }),
    });
    await loadCourses();
    await loadReport();
  };

  const handleDeleteCourse = async (id: string) => {
    await fetch(`/api/study/courses/${id}`, {
      method: 'DELETE',
      credentials: 'include',
    });
    await loadCourses();
    await loadReport();
  };

  const handleLogSession = async () => {
    if (!logCourseId || !logMinutes) return;
    setLogging(true);
    try {
      const res = await fetch('/api/study/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          course_id: logCourseId,
          duration_minutes: parseFloat(logMinutes),
          notes: logNotes || null,
        }),
      });
      if (res.ok) {
        setLogMinutes('');
        setLogNotes('');
        await Promise.all([loadSessions(), loadReport()]);
      }
    } catch { /* ignore */ } finally {
      setLogging(false);
    }
  };

  const handleDeleteSession = async (id: string) => {
    await fetch(`/api/study/sessions/${id}`, { method: 'DELETE', credentials: 'include' });
    await Promise.all([loadSessions(), loadReport()]);
  };

  const engagementColor = (level: string) => {
    if (level === 'High') return 'text-green-600 border-green-500';
    if (level === 'Medium') return 'text-yellow-600 border-yellow-500';
    return 'text-red-600 border-red-500';
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full">
        <p className="text-muted-foreground">Loading study tracker...</p>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <BookOpen className="h-6 w-6" />
          <h1 className="text-2xl font-bold">Study Tracker</h1>
          {report && (
            <Badge variant="outline" className={cn('text-sm', engagementColor(report.engagementLevel))}>
              {report.engagementLevel} Engagement
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-2">
          {streak > 0 && (
            <Badge variant="secondary" className="flex items-center gap-1">
              <Flame className="h-3.5 w-3.5 text-orange-500" />
              {streak} day streak
            </Badge>
          )}
          <div className="flex border rounded-md overflow-hidden">
            {(['7d', '30d', 'semester'] as const).map((w) => (
              <button
                key={w}
                className={cn(
                  'px-3 py-1.5 text-xs font-medium',
                  window === w ? 'bg-primary text-primary-foreground' : 'hover:bg-muted',
                )}
                onClick={() => setWindow(w)}
              >
                {w === '7d' ? '7 Days' : w === '30d' ? '30 Days' : 'Semester'}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left column: Courses + Report */}
        <div className="lg:col-span-2 space-y-6">
          {/* Report Card */}
          {report && report.courseStats.length > 0 && (
            <div className="border rounded-lg p-4 space-y-3">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                Weighted Report
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-muted-foreground border-b">
                      <th className="pb-2">Course</th>
                      <th className="pb-2 text-right">Total (min)</th>
                      <th className="pb-2 text-right">Sessions</th>
                      <th className="pb-2 text-right">Avg (min)</th>
                      <th className="pb-2 text-right">Weight</th>
                      <th className="pb-2 text-right">Contribution</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.courseStats.map((cs) => (
                      <tr key={cs.courseId} className="border-b last:border-0">
                        <td className="py-2">{cs.courseName}</td>
                        <td className="py-2 text-right">{cs.totalMinutes.toFixed(0)}</td>
                        <td className="py-2 text-right">{cs.sessionCount}</td>
                        <td className="py-2 text-right">{cs.averageMinutes.toFixed(1)}</td>
                        <td className="py-2 text-right">{(cs.weight * 100).toFixed(0)}%</td>
                        <td className="py-2 text-right font-medium">{cs.weightedContribution.toFixed(1)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="font-semibold border-t">
                      <td className="pt-2" colSpan={5}>Total Weighted Score</td>
                      <td className="pt-2 text-right">{report.totalWeightedScore.toFixed(1)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          {/* Weekly Trend Chart */}
          {trend.length > 0 && (
            <div className="border rounded-lg p-4 space-y-3">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                Weekly Study Hours
              </h2>
              <ResponsiveContainer width="100%" height={200}>
                <BarChart data={trend.map(t => ({ ...t, hours: Math.round(t.totalMinutes / 6) / 10 }))}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis
                    dataKey="weekStart"
                    tick={{ fontSize: 11 }}
                    tickFormatter={(v) => new Date(v + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                  />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip
                    formatter={(value: number) => [`${value} hrs`, 'Study Time']}
                    labelFormatter={(v) => `Week of ${new Date(v + 'T00:00:00').toLocaleDateString()}`}
                  />
                  <Bar dataKey="hours" fill="#6366f1" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Session Log */}
          <div className="border rounded-lg p-4 space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              Recent Sessions
            </h2>
            {sessions.length === 0 ? (
              <p className="text-sm text-muted-foreground">No sessions logged yet.</p>
            ) : (
              <div className="space-y-1 max-h-64 overflow-y-auto">
                {sessions.map((s) => (
                  <div key={s.id} className="flex items-center justify-between text-sm py-1.5 border-b last:border-0">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{s.study_courses?.name ?? 'Unknown'}</span>
                      <span className="text-muted-foreground">{s.duration_minutes} min</span>
                      {s.notes && <span className="text-muted-foreground text-xs">— {s.notes}</span>}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground">
                        {new Date(s.logged_at).toLocaleDateString()}
                      </span>
                      <button
                        onClick={() => handleDeleteSession(s.id)}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right column: Courses + Quick Log */}
        <div className="space-y-6">
          {/* Courses Panel */}
          <div className="border rounded-lg p-4 space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              Courses
            </h2>
            <div className="space-y-2">
              {courses.map((c) => (
                <div key={c.id} className="flex items-center justify-between text-sm">
                  <div className="flex items-center gap-2">
                    <div className="w-3 h-3 rounded-full" style={{ background: c.color }} />
                    <span>{c.name}</span>
                    <span className="text-xs text-muted-foreground">({(c.weight * 100).toFixed(0)}%)</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => handleArchiveCourse(c.id)}
                      className="text-muted-foreground hover:text-foreground"
                      title="Archive"
                    >
                      <Archive className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={() => handleDeleteCourse(c.id)}
                      className="text-muted-foreground hover:text-destructive"
                      title="Delete"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
              {courses.length === 0 && (
                <p className="text-xs text-muted-foreground">No courses yet. Add one below.</p>
              )}
            </div>
            <div className="space-y-1.5 pt-2 border-t">
              <Input
                placeholder="Course name"
                className="h-8 text-sm"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
              <div className="flex gap-1.5">
                <Input
                  type="number"
                  placeholder="Weight (0-1)"
                  className="h-8 text-sm flex-1"
                  value={newWeight}
                  onChange={(e) => setNewWeight(e.target.value)}
                  min={0}
                  max={1}
                  step={0.05}
                />
                <input
                  type="color"
                  className="h-8 w-8 rounded border cursor-pointer"
                  value={newColor}
                  onChange={(e) => setNewColor(e.target.value)}
                />
              </div>
              <Button
                size="sm"
                className="w-full h-8"
                disabled={!newName.trim() || creating}
                onClick={handleCreateCourse}
              >
                <Plus className="h-3.5 w-3.5 mr-1" />
                Add Course
              </Button>
            </div>
          </div>

          {/* Quick Log */}
          <div className="border rounded-lg p-4 space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              Log Study Session
            </h2>
            <div className="space-y-2">
              <select
                className="w-full h-8 text-sm rounded border bg-background px-2"
                value={logCourseId}
                onChange={(e) => setLogCourseId(e.target.value)}
              >
                <option value="">Select course...</option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <div className="flex gap-1.5">
                <Input
                  type="number"
                  placeholder="Minutes"
                  className="h-8 text-sm flex-1"
                  value={logMinutes}
                  onChange={(e) => setLogMinutes(e.target.value)}
                  min={1}
                />
              </div>
              <Input
                placeholder="Notes (optional)"
                className="h-8 text-sm"
                value={logNotes}
                onChange={(e) => setLogNotes(e.target.value)}
              />
              <Button
                size="sm"
                className="w-full h-8"
                disabled={!logCourseId || !logMinutes || logging}
                onClick={handleLogSession}
              >
                Log Session
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
