// Backward-compatible project entry point. The calendar rules live in shared
// utilities so other modules can use them without depending on Projects.
export {
  weeklyWorkPeriods,
  weeklyWorkPeriodForDate,
  weeklyWorkPeriodForTimestamp,
  selectedWeeklyWorkPeriod,
  weeklyPeriodCalendar,
  weeklyPeriodWhere,
} from '../../utils/weekly-period-calendar';
export type { WeeklyWorkPeriod } from '../../utils/weekly-period-calendar';
