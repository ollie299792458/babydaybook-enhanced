export interface ActionMeta {
  label: string;
  color: string;
}

export interface BabyMeta {
  baby_name: string;
  gender: string;
  birthday: string;
  age_days: number;
  age_weeks: number;
  first_date: string;
  last_date: string;
  daytime_range: string;
  sleep_prediction_nap_count: number | null;
  timezone: string;
  db_file: string;
  generated_at: string;
  action_meta: Record<string, ActionMeta>;
}

export interface LongestSleepRecord {
  dur_min: number;
  date: string;
  start_iso: string;
  end_iso: string;
}

export interface KpiSummary {
  days_tracked: number;
  total_actions: number;
  latest_weight_kg: number | null;
  latest_weight_pct: number | null;
  weight_gain_from_birth_kg: number | null;
  recent_gain_g_day: number | null;
  recent_gain_error_g_day: number | null;
  recent_gain_label: string;
  avg7_sleep_h: number;
  avg7_longest_stretch_h: number;
  longest_sleep_ever: LongestSleepRecord;
  avg7_feeds_day: number;
  avg7_diapers_day: number;
  vitd_adherence_pct: number;
  vitd_days: number;
  vitd_streak: number;
}

export interface InsightItem {
  title: string;
  badge: string;
  text: string;
}

export interface ActogramEvent {
  type: string;
  start_h: number;
  end_h: number;
  dur_min: number;
  volume?: number;
  group: string;
  notes: string;
}

export interface ActogramDay {
  date: string;
  day_num: number;
  week_num: number;
  events: ActogramEvent[];
  milestones: string[];
}

export interface CircadianHour {
  hour: number;
  sleep_pct: number;
  feed_per_day: number;
}

export interface CircadianProfile {
  all: CircadianHour[];
  early: CircadianHour[];
  recent: CircadianHour[];
}

export interface DaytimeSleepEpisode {
  start_ms: number;
  end_ms: number;
  start_h: number;
  end_h: number;
  dur_min: number;
}

export interface SleepDaily {
  date: string;
  day_num: number;
  total_min: number;
  day_min: number;
  night_min: number;
  rolling7_total_min: number;
  nap_count: number;
  rolling7_nap_count: number;
  avg_nap_min: number;
  longest_stretch_min: number;
  daytime_sleeps: DaytimeSleepEpisode[];
  prev_night_end_ms: number | null;
  prev_night_end_h: number | null;
  actual_bed_h: number | null;
}

export interface NapCountBucket {
  nap_count: number;
  probability: number;
  days?: number;
}

export interface NapConsolidationRules {
  night_continuation_gap_min: number;
  merge_gap_min: number;
  min_nap_min: number;
  exclude_bedtime_onset: boolean;
}

export interface ConsolidatedNapDay {
  date: string;
  raw_count: number;
  consolidated_count: number;
  rolling7_consolidated: number;
  dropped_night_continuation: number;
  merged_fragments: number;
  dropped_micro: number;
  dropped_bedtime: number;
  actual_wake_h: number | null;
  actual_bed_h: number | null;
  notes: string[];
}

export interface DaytimeWindowStats {
  wake_median_h: number | null;
  wake_p25_h: number | null;
  wake_p75_h: number | null;
  bed_median_h: number | null;
  bed_p25_h: number | null;
  bed_p75_h: number | null;
  suggested_range: string | null;
}

export type NapSettingRecommendationAction = "keep" | "raise" | "lower" | "set";

export interface NapSettingAdvisorData {
  rules: NapConsolidationRules;
  configured_app_nap_count: number | null;
  recommended_nap_count: number;
  action: NapSettingRecommendationAction;
  raw_recommended_nap_count: number;
  raw_action: NapSettingRecommendationAction;
  daytime_range: string;
  day_start_hour: number;
  day_end_hour: number;
  last_date: string;
  last_date_is_partial: boolean;
  window_days: number;
  consolidated_avg: number;
  consolidated_median: number;
  consolidated_mode: number;
  consolidated_p25: number;
  consolidated_p75: number;
  raw_avg: number;
  raw_median: number;
  raw_mode: number;
  daytime_window_stats: DaytimeWindowStats;
  total_dropped_night_continuation: number;
  total_merged_fragments: number;
  total_dropped_micro: number;
  total_dropped_bedtime: number;
  recent7_avg: number | null;
  prior7_avg: number | null;
  trend_delta: number | null;
  distribution: NapCountBucket[];
  daily: ConsolidatedNapDay[];
  recent_cleanup_examples: ConsolidatedNapDay[];
}

export interface SleepWeekly {
  week: number;
  label: string;
  start_date: string;
  end_date: string;
  avg_total_h: number;
  avg_night_h: number;
  avg_day_h: number;
  night_pct: number;
  avg_longest_h: number;
  max_longest_h: number;
  avg_naps: number;
  avg_wake_window_min: number;
}

export interface FeedingDaily {
  date: string;
  day_num: number;
  bf_count: number;
  bf_total_min: number;
  bf_left_min: number;
  bf_right_min: number;
  bottle_count: number;
  bottle_bm_ml: number;
  bottle_formula_ml: number;
  bottle_other_ml: number;
  pump_count: number;
  pump_ml: number;
}

export interface SideBalance {
  left_min: number;
  right_min: number;
  left_sessions: number;
  right_sessions: number;
}

export type BreastPreferencePeriodKey = "morning" | "afternoon" | "evening" | "night";
export type BreastPreferenceFeedType = "left_only" | "right_only" | "both";
export type BreastPreferenceSeverity = "balanced" | "mild" | "moderate" | "strong";
export type BreastPreferenceTrend = "worsening" | "improving" | "stable" | "insufficient";

export interface BreastPreferenceSession {
  date: string;
  hour: number;
  period: BreastPreferencePeriodKey;
  left_min: number;
  right_min: number;
  feed_type: BreastPreferenceFeedType;
  short_left_latch: boolean;
  short_right_latch: boolean;
}

export interface BreastPreferenceDaily {
  date: string;
  day_num: number;
  left_min: number;
  right_min: number;
  total_min: number;
  right_share_pct: number | null;
  rolling7_right_share_pct: number | null;
  left_only_count: number;
  right_only_count: number;
  both_count: number;
  left_latches: number;
  right_latches: number;
  short_left_count: number;
  short_right_count: number;
  avg_left_latch_min: number | null;
  avg_right_latch_min: number | null;
  pump_left_ml: number;
  pump_right_ml: number;
  pump_both_ml: number;
  pump_left_sessions: number;
  pump_right_sessions: number;
  pump_both_sessions: number;
}

export interface BreastPreferenceWeekly {
  week: number;
  label: string;
  start_date: string;
  end_date: string;
  feeds_total: number;
  left_only_count: number;
  both_count: number;
  right_only_count: number;
  left_only_pct: number;
  both_pct: number;
  right_only_pct: number;
  right_share_pct: number | null;
  avg_left_latch_min: number | null;
  avg_right_latch_min: number | null;
  short_left_count: number;
  short_left_pct: number;
  short_right_count: number;
  short_right_pct: number;
  pump_left_ml: number;
  pump_right_ml: number;
}

export interface BreastPreferencePeriodStat {
  period: BreastPreferencePeriodKey;
  label: string;
  feeds: number;
  left_min: number;
  right_min: number;
  right_share_pct: number | null;
  left_only_count: number;
  right_only_count: number;
  both_count: number;
  left_only_pct: number;
  right_only_pct: number;
  avg_left_latch_min: number | null;
  avg_right_latch_min: number | null;
  short_left_count: number;
  short_right_count: number;
}

export interface BreastPreferencePumpSummary {
  has_side_data: boolean;
  left_ml: number;
  right_ml: number;
  both_ml: number;
  left_sessions: number;
  right_sessions: number;
  both_sessions: number;
  left_share_pct: number | null;
  right_share_pct: number | null;
  avg_left_ml: number | null;
  avg_right_ml: number | null;
}

export interface BreastPreferenceSummary {
  window_days: number;
  left_min: number;
  right_min: number;
  left_share_pct: number;
  right_share_pct: number;
  left_sessions: number;
  right_sessions: number;
  left_only_count: number;
  right_only_count: number;
  both_count: number;
  left_only_pct: number;
  right_only_pct: number;
  avg_left_latch_min: number | null;
  avg_right_latch_min: number | null;
  short_left_count: number;
  short_left_pct: number;
  short_right_count: number;
  short_right_pct: number;
  dominant_side: "right" | "left" | "balanced";
  severity: BreastPreferenceSeverity;
  trend: BreastPreferenceTrend;
  recent7_right_share_pct: number | null;
  prior7_right_share_pct: number | null;
  delta_7d_pts: number | null;
  slope_14d_pts_per_week: number | null;
  periods: BreastPreferencePeriodStat[];
  pumping: BreastPreferencePumpSummary;
}

export interface BreastPreferenceData {
  short_latch_threshold_min: number;
  last_date_is_partial: boolean;
  daily: BreastPreferenceDaily[];
  weekly: BreastPreferenceWeekly[];
  sessions: BreastPreferenceSession[];
  summary: BreastPreferenceSummary;
}

export interface FeedingPeriodStats {
  days: number;
  sessions: number;
  sessions_per_day: number;
  avg_session_min: number;
  daily_min: number;
  start_date: string | null;
  end_date: string | null;
}

export interface FeedingSessionPoint {
  date: string;
  dur_min: number;
}

export interface FeedingEfficiencyComparison {
  mode: "early_vs_recent" | "custom_date";
  split_date: string | null;
  before_label: string;
  after_label: string;
  before: FeedingPeriodStats;
  after: FeedingPeriodStats;
}

export interface FeedIntervalWeek {
  week: number;
  label: string;
  median_h: number;
  avg_h: number;
  count: number;
}

export interface DayNightFeedDaily {
  date: string;
  day_num: number;
  day_feeds: number;
  night_feeds: number;
  day_bf_min: number;
  night_bf_min: number;
  day_bottle_ml: number;
  night_bottle_ml: number;
  day_share_pct: number;
  rolling7_day_share_pct: number;
  rolling7_day_bf_share_pct: number;
}

export interface DayNightFeedWeekly {
  week: number;
  label: string;
  start_date: string;
  end_date: string;
  day_feeds: number;
  night_feeds: number;
  day_feeds_per_day: number;
  night_feeds_per_day: number;
  day_share_pct: number;
  day_bf_min_per_day: number;
  night_bf_min_per_day: number;
  day_bf_share_pct: number;
  bottle_count: number;
  bottle_avg_ml: number;
}

export type BottleTimeOfDayPeriod = "morning" | "afternoon" | "evening" | "night";
export type BottleUptakeTier = "taste" | "partial" | "good" | "full";

export interface BottleAttempt {
  date: string;
  time: string;
  hour: number;
  period: BottleTimeOfDayPeriod;
  volume_ml: number;
  milk_type: string;
  tier: BottleUptakeTier;
  rolling5_ml: number;
  notes: string;
}

export type WeightSource = "health_visitor" | "clinical" | "home" | "uncertain";

export interface GrowthPoint {
  date: string;
  age_days: number;
  age_weeks: number;
  value: number;
  percentile: number;
  gain_g_day?: number | null;
  source?: WeightSource;
  error_kg?: number;
  clinical_residual_kg?: number | null;
  notes: string;
}

export interface WeightGainInterval {
  from_date: string;
  to_date: string;
  from_age_days: number;
  to_age_days: number;
  days: number;
  from_kg: number;
  to_kg: number;
  delta_g: number;
  g_per_day: number;
  g_per_week: number;
  error_g_per_day: number;
  from_pct: number;
  to_pct: number;
  from_source: WeightSource;
  to_source: WeightSource;
}

export interface HomeWeighInResidual {
  date: string;
  age_weeks: number;
  measured_kg: number;
  clinical_interp_kg: number;
  residual_g: number;
  error_kg: number;
  within_margin: boolean;
  notes: string;
}

export interface WeightAssessment {
  hv_intervals: WeightGainInterval[];
  clinical_intervals: WeightGainInterval[];
  all_intervals: WeightGainInterval[];
  latest_hv_gain: WeightGainInterval | null;
  overall_hv_gain: WeightGainInterval | null;
  weighted_recent_g_day: number | null;
  weighted_recent_error_g_day: number | null;
  home_residuals: HomeWeighInResidual[];
  margin_assumptions: {
    health_visitor_g: number;
    clinical_g: number;
    home_g: number;
    uncertain_g: number;
  };
}

export interface WhoCurvePoint {
  week: number;
  day: number;
  p3: number;
  p10: number;
  p15: number;
  p20: number;
  p30: number;
  p40: number;
  p50: number;
  p60: number;
  p70: number;
  p80: number;
  p85: number;
  p90: number;
  p97: number;
}

export type GrowthMetricKey = "weight" | "length" | "head";

export interface GrowthSection {
  weight: GrowthPoint[];
  length: GrowthPoint[];
  head: GrowthPoint[];
  who_curves: Record<GrowthMetricKey, WhoCurvePoint[]>;
  weight_assessment: WeightAssessment;
}

export interface MilestonesAndHealth {
  moments: Array<{ date: string; description: string }>;
  vaccinations: Array<{ date: string; time: string; title: string; notes: string }>;
  doctor_visits: Array<{ date: string; time: string; category: string; notes: string }>;
  temperatures: Array<{ date: string; time: string; temp_c: number; notes: string }>;
  symptoms: Array<{ date: string; time: string; symptom: string; notes: string }>;
  paracetamol: Array<{ date: string; time: string; notes: string }>;
}

export interface DiaperDaily {
  date: string;
  pee_only: number;
  poo_only: number;
  both: number;
  total: number;
  wet_total: number;
  dirty_total: number;
}

export interface WalkDaily {
  date: string;
  sling_min: number;
  bassinet_min: number;
  other_min: number;
}

export interface TummyDaily {
  date: string;
  awake_min: number;
  sleep_min: number;
  other_min: number;
}

export interface VitaminDDay {
  date: string;
  count: number;
  taken: boolean;
}

export interface CaregiverSummary {
  id: string;
  default_name: string;
  total: number;
  share_pct: number;
  day_count: number;
  night_count: number;
  top_types: Array<{ label: string; count: number }>;
  hourly: number[];
}

export interface ActivitiesAndDiapers {
  diapers_daily: DiaperDaily[];
  walks_daily: WalkDaily[];
  tummy_daily: TummyDaily[];
  exercise_breakdown: Array<{ group: string; count: number }>;
  exercise_weekly: Array<{ week: number; label: string; counts: Record<string, number> }>;
  vitamin_d_calendar: VitaminDDay[];
  caregivers: CaregiverSummary[];
}

export type NightTrainerScope = "whole_night" | "first_stretch";

export interface NightFeedEvent {
  time: string;
  hour: number;
  gap_h: number;
  pre_feed_wake_min: number | null;
  is_first_stretch: boolean;
}

export interface NightTrainerNight {
  night_date: string;
  bedtime_h: number | null;
  bedtime_time: string | null;
  pre_bed_feeds_count: number;
  feeds: NightFeedEvent[];
  had_tank_up: boolean;
  tank_up_time: string | null;
  day_feeds_count: number;
  day_gaps_count: number;
  day_under_2h_pct: number | null;
  day_max_gap_h: number | null;
}

export interface NightTrainerProjectionPoint {
  date: string;
  day_offset: number;
  projected_min_h: number;
  est_weight_kg: number;
  weight_cap_h: number;
}

export interface NightTrainerSummary {
  scope: NightTrainerScope;
  target_min_h: number;
  recommended_min_h: number;
  readiness: "step_up" | "hold" | "ease";
  readiness_reason: string;
  est_weight_kg: number | null;
  weight_gain_g_day: number;
  weight_max_stretch_h: number;
  compliance_pct: number;
  compliant_feeds: number;
  total_feeds: number;
  median_pre_feed_wake_min: number | null;
  wake_buckets: {
    calm_0_5m: number;
    soothed_6_20m: number;
    long_over_20m: number;
    early_under_target: number;
  };
  tank_up_pct: number;
  tank_up_nights: number;
  total_nights: number;
  avg_min_gap_h: number | null;
  avg_max_gap_h: number | null;
  latest_min_gap_h: number | null;
  latest_max_gap_h: number | null;
  avg_night_feeds: number;
  daytime_impact: {
    high_day_nights: number;
    high_day_avg_night_feeds: number | null;
    high_day_avg_min_gap_h: number | null;
    low_day_nights: number;
    low_day_avg_night_feeds: number | null;
    low_day_avg_min_gap_h: number | null;
  };
  day_under_2h_avg_pct: number | null;
  day_night_preview: {
    days: number;
    day_feeds_avg: number;
    night_feeds_avg: number;
    day_share_pct: number;
  };
  projection_step_days: number;
  projection: NightTrainerProjectionPoint[];
}

export interface NightTrainerData {
  night_start_hour: number;
  night_end_hour: number;
  est_weight_kg: number | null;
  weight_gain_g_day: number;
  last_weight_date: string | null;
  last_date: string;
  nights: NightTrainerNight[];
}

export interface AnalyticsResult {
  meta: BabyMeta;
  kpis: KpiSummary;
  insights: InsightItem[];
  actogram: ActogramDay[];
  circadian: CircadianProfile;
  sleep: {
    daily: SleepDaily[];
    weekly: SleepWeekly[];
    nap_advisor: NapSettingAdvisorData;
    night_trainer: NightTrainerData;
  };
  feeding: {
    daily: FeedingDaily[];
    side_balance: SideBalance;
    breast_preference: BreastPreferenceData;
    efficiency_comparison: FeedingEfficiencyComparison;
    bf_sessions: FeedingSessionPoint[];
    intervals_by_week: FeedIntervalWeek[];
    day_night_daily: DayNightFeedDaily[];
    day_night_weekly: DayNightFeedWeekly[];
    bottle_attempts: BottleAttempt[];
  };
  growth: GrowthSection;
  milestones_and_health: MilestonesAndHealth;
  activities_and_diapers: ActivitiesAndDiapers;
}
