export interface OHLCV {
  time: number; // unix ms
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quoteVolume?: number;
  takerBuyQuoteVolume?: number;
}

export interface DataSourceHealth {
  id: string;
  name: string;
  role: string;
  status: 'ONLINE' | 'DEGRADED' | 'OFFLINE';
  latencyMs: number;
  lastUpdatedAt: number;
  recordsCount?: number;
  detail?: string;
}

export interface MarketDataProvenance {
  source: string;
  symbol?: string;
  marketType: 'SPOT' | 'FUTURES_PERP' | 'INDEX' | 'HYBRID';
  timestamp: number;
  receivedAt: number;
  isStale: boolean;
  qualityStatus: 'LIVE' | 'STALE' | 'ERROR';
}

export interface DataQualityReport {
  source: string;
  fetchedAt: number;
  latencyMs: number;
  freshnessSec: number;
  isStale: boolean;
  hasMissingValues: boolean;
  hasOutliers: boolean;
  completenessPct: number;
  status: 'LIVE' | 'STALE' | 'ERROR';
  statusLevel?: 'LIVE' | 'DELAYED' | 'STALE' | 'DEGRADED' | 'INVALID' | 'OFFLINE';
  timeframe?: Timeframe;
  invalidBarsRemoved?: number;
  corruptBarsRemoved?: number;
  outlierCount?: number;
  verifiedHighVolatilityBars?: number;
  gapCount?: number;
  missingGapBars?: number;
  integrityClassification?:
    | 'CLEAN'
    | 'VERIFIED_VOLATILITY'
    | 'CORRUPT_DATA'
    | 'CROSS_EXCHANGE_ANOMALY'
    | 'MISSING_OR_DELAYED';
  isIntegrityVerified?: boolean;
  candleConfirmationStatus?: 'CLOSED_CANDLE' | 'PREVIEW_ONLY';
  warnings: string[];
  consensusExchanges?: string[];
  crossExchangeSpreadBps?: number;
  outlierSymbols?: string[];
  sourcesHealth?: DataSourceHealth[];
  streamMode?: 'WEBSOCKET_SSE' | 'REST_SWR';
  provenance?: MarketDataProvenance;
}

export interface MarketTicker {
  symbol: string; // e.g. 'BTCUSDT'
  baseAsset: string; // e.g. 'BTC'
  quoteAsset: string; // e.g. 'USDT'
  exchange: string;
  marketType?: 'SPOT' | 'FUTURES_PERP';
  receiveTimestamp?: number;
  sourceTimestamp?: number;
  price: number;
  priceChange24hPct: number;
  high24h: number;
  low24h: number;
  volume24hQuote: number;
  volume24hBase: number;
  fundingRate?: number;
  openInterestUsd?: number;
  longShortRatio?: number;
  takerBuySellRatio?: number;
  markPrice?: number;
  indexPrice?: number;
  spreadPct?: number;
  consensusSources?: number;
  crossExchangeSpreadBps?: number;
  venuePrices?: Partial<Record<'Binance' | 'Bybit' | 'OKX', number>>;
}

export interface GlobalMarketOverview {
  totalMarketCapUsd: number;
  totalVolume24hUsd: number;
  btcDominance: number;
  ethDominance: number;
  total3MarketCapUsd: number;
  marketCapChange24hPct: number;
  fearGreedValue: number | null;
  fearGreedLabel: string;
  altcoinSeasonScore: number | null;
  btcMempoolFastFeeSat?: number | null;
  btcHashrateEh?: number | null;
  btcTx24h?: number | null;
  onChainConnected: boolean;
  onChainNote: string;
  dataQuality: DataQualityReport;
}

export interface OrderBookLevel {
  price: number;
  qty: number;
  totalQuote: number;
}

export interface OrderBookSnapshot {
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  bestBid: number;
  bestAsk: number;
  spreadPct: number;
  bidImbalancePct: number;
  source?: string;
}

export interface NewsItem {
  id: string;
  title: string;
  source: string;
  url: string;
  publishedAt: string;
  ageMinutes: number;
  impact: 'TÍCH CỰC' | 'TIÊU CỰC' | 'CHƯA RÕ';
  horizon: 'NGẮN HẠN' | 'DÀI HẠN';
  relevance: 'CAO' | 'TRUNG BÌNH' | 'THẤP';
  category: string;
}

export type Timeframe = '1m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1d' | '1w';

export interface TechnicalMetrics {
  timeframe: Timeframe;
  currentPrice: number;
  ema9: number;
  ema21: number;
  ema50: number;
  ema200: number;
  ema200Ready?: boolean;
  sma20: number;
  rsi14: number;
  macdLine: number;
  macdSignal: number;
  macdHistogram: number;
  atr14: number;
  atrPct: number;
  adx14: number;
  bbUpper: number;
  bbMiddle: number;
  bbLower: number;
  bbWidthPct: number;
  vwap: number;
  sessionVwap?: number;
  rollingVwap?: number;
  anchoredVwap?: number;
  stochastic?: { k: number; d: number };
  cci20?: number;
  roc12?: number;
  momentum10?: number;
  obvTrend?: 'UP' | 'DOWN' | 'FLAT';
  mfi14?: number;
  volumeProfile?: {
    poc: number;
    vah: number;
    val: number;
    ready?: boolean;
    status?: 'READY' | 'NOT_READY';
    isApproximation?: boolean;
    approximationNote?: string;
  };
  indicatorReadiness?: {
    ema9?: boolean;
    ema21?: boolean;
    ema50?: boolean;
    ema200: boolean;
    rsi14?: boolean;
    macd?: boolean;
    atr14?: boolean;
    adx14: boolean;
    bollingerBands?: boolean;
    stochastic?: boolean;
    cci20?: boolean;
    mfi14?: boolean;
    obvTrend?: boolean;
    volumeProfile?: boolean;
    ichimokuCloud: boolean;
  };
  notReadyIndicators?: string[];
  structure: 'TĂNG (HH/HL)' | 'GIẢM (LH/LL)' | 'ĐI NGANG (RANGE)';
  bosDetected: 'TĂNG' | 'GIẢM' | 'KHÔNG';
  chochDetected: 'TĂNG' | 'GIẢM' | 'KHÔNG';
  supportLevels: number[];
  resistanceLevels: number[];
  candlestickPattern: string;
  trendScore: number; // -100 to +100
  ichimoku?: {
    tenkan: number;
    kijun: number;
    senkouA: number;
    senkouB: number;
    cloudBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    chikouBias?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    cloudReady?: boolean;
  };
  fibonacci?: {
    swingHigh: number;
    swingLow: number;
    fib382: number;
    fib500: number;
    fib618: number;
    fib786: number;
  };
}

export interface LiquidityMetrics {
  buySidePools: number[];
  sellSidePools: number[];
  equalHighs: number[];
  equalLows: number[];
  fairValueGaps: Array<{ type: 'BULLISH_FVG' | 'BEARISH_FVG'; top: number; bottom: number }>;
  nearestOrderBlock: { type: 'DEMAND' | 'SUPPLY'; high: number; low: number } | null;
  liquiditySweep: 'SWEEP_LOW_BULLISH' | 'SWEEP_HIGH_BEARISH' | 'KHÔNG';
  trapRisk: 'BULL_TRAP' | 'BEAR_TRAP' | 'THẤP';
}

export interface AdvancedQuantMetrics {
  hurstExponent: number;
  hurstRegime: 'TRENDING_PERSISTENT' | 'RANDOM_WALK' | 'MEAN_REVERTING';
  kalmanFairValue: number;
  kalmanZScore: number;
  kalmanSlopePct: number;
  shannonEntropy: number;
  kaufmanEfficiency: number;
  signalClarityScore: number;
  garmanKlassVolPct: number;
  var95Pct: number;
  cvar95Pct: number;
  vwapZScore: number;
  cvdFlowBias: number;
  halfKellyPct: number;
  btcCorrelation: number | null;
  btcBeta: number | null;
  idiosyncraticAlphaPct: number | null;
}

export interface QuantMetrics {
  sampleSize: number;
  annualizedVolatilityPct: number;
  sharpeEstimate: number;
  sortinoEstimate: number;
  maxDrawdownWindowPct: number;
  momentumZScore: number;
  meanReversionZScore: number;
  historicalBullContinuationProb: number;
  historicalBearContinuationProb: number;
  continuationSampleCount?: number;
  continuationStatus?: 'READY' | 'INSUFFICIENT_SAMPLE';
  bullContinuationCi95?: [number, number];
  bearContinuationCi95?: [number, number];
  roundTripCostR?: number;
  expectedValueR: number | null;
  expectedValueStatus?: 'VERIFIED_STRATEGY_OUTCOMES' | 'UNVERIFIED_REQUIRES_STRATEGY_OUTCOMES';
  trendContinuationFreqPct?: number;
  forecastProbabilityPct?: number | null;
  calibratedProbabilityPct?: number | null;
  calibrationStatus?: 'CALIBRATED_OOS' | 'NOT_CALIBRATED';
  volatilityRegime: 'NÉN BIẾN ĐỘNG' | 'BÌNH THƯỜNG' | 'BÙNG NỔ BIẾN ĐỘNG';
  isCalibrated: boolean;
  advanced?: AdvancedQuantMetrics;
}

export type MarketRegimeType =
  | 'Tăng trưởng mạnh (Strong Bull)'
  | 'Xu hướng tăng (Bull)'
  | 'Đi ngang (Sideways)'
  | 'Dao động biên độ (Range-bound)'
  | 'Xu hướng giảm (Bear)'
  | 'Giảm sâu (Strong Bear)'
  | 'Biến động cao (High Volatility)'
  | 'Nén biến động (Volatility Compression)'
  | 'Bứt phá xu hướng (Breakout)'
  | 'Tích lũy / Phân phối (Accumulation / Distribution)'
  | 'Bất định / Xung đột (Uncertain Regime)'
  | 'Hoảng loạn (Panic)'
  | 'Đầu cơ cực độ (Extreme Speculation)';

export interface MarketRegimeResult {
  primaryRegime: MarketRegimeType;
  volatilityState: 'Biến động thấp' | 'Biến động trung bình' | 'Biến động cao' | 'Bùng nổ biến động';
  riskAppetite: 'Risk-On' | 'Trung tính' | 'Risk-Off';
  recommendedStrategy: string;
  positionSizeMultiplier: number;
  summaryVi: string;
  factors: Array<{ name: string; value: string; status: 'TÍCH CỰC' | 'TRUNG TÍNH' | 'CẢNH BÁO' }>;
}

export type AgentId =
  | 'AGENT_01_MARKET_INTEL'
  | 'AGENT_02_TECHNICAL'
  | 'AGENT_03_QUANT'
  | 'AGENT_04_SMART_MONEY'
  | 'AGENT_05_DERIVATIVES'
  | 'AGENT_06_ONCHAIN'
  | 'AGENT_07_NEWS_GEO'
  | 'AGENT_08_SENTIMENT'
  | 'AGENT_09_PATTERN'
  | 'AGENT_10_MACRO'
  | 'AGENT_11_RISK_GATE'
  | 'AGENT_12_CONTRARIAN'
  | 'AGENT_13_AUDITOR'
  | 'AGENT_14_EXECUTION'
  | 'AGENT_15_SYNTHESIS';

export type AgentStatus =
  | 'CHỜ'
  | 'THU THẬP'
  | 'PHÂN TÍCH'
  | 'PHẢN BIỆN'
  | 'KIỂM TRA'
  | 'HOÀN TẤT'
  | 'LỖI';

export interface AgentDefinition {
  id: AgentId;
  code: string;
  nameVi: string;
  nameEn?: string;
  roleVi: string;
  roleEn?: string;
  category: 'TÌNH BÁO' | 'ĐỊNH LƯỢNG & KỸ THUẬT' | 'DÒNG TIỀN & PHÁI SINH' | 'PHẢN BIỆN & RỦI RO' | 'TỔNG HỢP';
  ring: 1 | 2 | 3;
  hasVetoPower: boolean;
  inputsRequired: string[];
  descriptionVi: string;
  descriptionEn?: string;
}

export interface AgentReport {
  agentId: AgentId;
  agentCode: string;
  agentName: string;
  stance: 'LONG' | 'SHORT' | 'WAIT' | 'NO TRADE' | 'VETO';
  confidence: number;
  thesis: string;
  evidence: string[];
  counterEvidence: string[];
  invalidationCondition: string;
  dataAvailable: boolean;
  dataNote?: string;
}

export interface DebateRound {
  roundNumber: number;
  titleVi: string;
  titleEn?: string;
  timestamp: number;
  participants: string[];
  summary: string;
  conflicts: Array<{
    topic: string;
    sideA: string;
    sideB: string;
    severity: 'CAO' | 'TRUNG BÌNH' | 'THẤP';
  }>;
  entries: Array<{
    agentCode: string;
    agentName: string;
    action: string;
    argument: string;
    changedPosition?: boolean;
    changeReason?: string;
  }>;
}

export type SignalDirection = 'LONG' | 'SHORT' | 'WAIT' | 'NO TRADE' | 'HIGH RISK' | 'DATA INSUFFICIENT';
export type SignalQualityTier = 'S0' | 'S1' | 'S2' | 'S3' | 'S4';
export type SignalLifecycleStatus =
  | 'Mới phát hiện'
  | 'Chờ xác nhận'
  | 'Đang hoạt động'
  | 'TP1 đạt'
  | 'TP2 đạt'
  | 'TP3 đạt'
  | 'SL đạt'
  | 'Hết hiệu lực'
  | 'Hủy'
  | 'Không đủ dữ liệu';

export interface ConfidenceBreakdown {
  dataQuality: number;
  multiTimeframe: number;
  technicalStructure: number;
  quantitativeEvidence: number;
  liquidityEvidence: number;
  derivativesConfirmation: number;
  sentimentMacro: number;
  contrarianPenalty: number;
  riskGateAdjustment: number;
}

export interface TradingSignal {
  signalId: string;
  strategyId: string;
  strategyName: string;
  asset: string;
  symbol: string;
  exchange: string;
  detectedAt: number;
  referencePrice: number;
  direction: SignalDirection;
  timeframe: Timeframe;
  entryZone: { min: number; max: number };
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  takeProfit3: number;
  riskReward: number;
  grossRiskReward?: number;
  netRiskReward?: number;
  estimatedCostPct?: number;
  riskLevel: 'THẤP' | 'TRUNG BÌNH' | 'CAO' | 'RẤT CAO';
  estimatedProbabilityPct: number;
  trendContinuationFreqPct?: number;
  historicalWinRatePct?: number | null;
  forecastProbabilityPct?: number | null;
  calibratedWinProbabilityPct?: number | null;
  confidenceScore: number;
  confidenceBreakdown: ConfidenceBreakdown;
  qualityTier: SignalQualityTier;
  isModelCalibrated: boolean;
  calibrationStatus?: 'CALIBRATED_OOS' | 'NOT_CALIBRATED';
  calibrationNotice: string;
  sampleSize: number;
  agreeingAgents: number;
  opposingAgents: number;
  mainThesis: string;
  contrarianThesis: string;
  confirmationConditions: string[];
  invalidationConditions: string[];
  riskGateVerdict: 'CHẤP NHẬN TÍN HIỆU' | 'HẠ CẤP TÍN HIỆU' | 'CẦN XÁC NHẬN THÊM' | 'KHÔNG GIAO DỊCH' | 'TẠM DỪNG PHÂN TÍCH';
  riskGateNotes: string;
  status: SignalLifecycleStatus;
  dataFreshnessSec: number;
  dataCompletenessPct: number;
  mfePct: number;
  maePct: number;
  lastCheckedPrice: number;
  lastCheckedAt: number;
  realizedNetR?: number;
  holdingTimeMs?: number;
  modelVersion?: string;
  strategyVersion?: string;
  marketRegime?: MarketRegimeType;
  candleConfirmationStatus?: 'CLOSED_CANDLE' | 'PREVIEW_ONLY';
  previewDirection?: SignalDirection;
  candleCloseTime?: number;
  dataTimestamp?: number;
  mtfRoles?: {
    higherTf?: Timeframe;
    lowerTf?: Timeframe;
    alignment: 'ALIGNED' | 'CONFLICT' | 'NEUTRAL';
  };
  supportingFactors?: string[];
  opposingFactors?: string[];
  coinQuality?: CoinQualityAssessment;
  liquiditySweepEvent?: LiquiditySweepDetection | null;
  wallPersistenceStatus?: string | null;
}

export interface CalibrationReliabilityBin {
  label: string;
  predictedCenterPct: number;
  actualWinRatePct: number;
  count: number;
}

export interface CalibrationMetricsSummary {
  sampleCount: number;
  oosSampleCount?: number;
  calibrationStatus: 'READY' | 'NOT_CALIBRATED' | 'INSUFFICIENT_SAMPLE';
  isOutOfSampleCalibrated?: boolean;
  modelVersionMatched?: string | null;
  timeframeMatched?: Timeframe | null;
  calibratedWinProbabilityPct?: number | null;
  calibrationNotice?: string;
  brierScore: number | null;
  logLoss: number | null;
  ecePct: number | null;
  winRatePct: number;
  profitFactor: number;
  expectancyR: number;
  recoveryFactor: number;
  reliabilityBins: CalibrationReliabilityBin[];
}

export type AnalysisMode = 'quick_scan' | 'deep_analysis' | 'full_debate' | 'market_wide';

export interface GroundingCitation {
  title: string;
  uri: string;
}

export interface CalibratedDecisionGateResult {
  available: boolean;
  model: 'gemini-decision-1' | null;
  evaluatedAt: number;
  latencyMs?: number;
  reason?: string;
  tradeViabilityProbPct: number | null;
  tradeViabilityConfidencePct: number | null;
  macroRegime: string | null;
  macroRegimeProbabilities?: Record<string, number>;
  trapRiskScoreNormalizedPct: number | null;
  trapRiskLevelLabel?: string | null;
  executionPosture: string | null;
  executionPostureConfidencePct: number | null;
  zeroOutputTokensVerified?: boolean;
}

export interface DebateStreamEvent {
  phase: 'market_data' | 'quant_microstructure' | 'decision_gate' | 'gemini_thinking' | 'complete' | 'error';
  stepNumber: number;
  totalSteps: number;
  labelVi: string;
  labelEn: string;
  detail?: string;
  thoughtDelta?: string;
  decisionGate?: CalibratedDecisionGateResult;
  session?: DebateSession;
  error?: string;
}

export interface DebateSession {
  sessionId: string;
  symbol: string;
  timeframe: Timeframe;
  mode: AnalysisMode;
  startedAt: number;
  completedAt: number;
  aiEngine: 'GEMINI_MULTI_AGENT' | 'LOCAL_QUANT_FALLBACK';
  aiStatusMessage: string;
  modelUsed?: string;
  thinkingLevelUsed?: string;
  groundingSources?: GroundingCitation[];
  decisionGate?: CalibratedDecisionGateResult;
  modelCapabilityRegistry?: import('./geminiRegistry').GeminiModelRegistrySnapshot;
  agentReports: AgentReport[];
  rounds: DebateRound[];
  unresolvedRisks: string[];
  finalSignal: TradingSignal;
}

export type BacktestStrategyType =
  | 'Trend Following'
  | 'Breakout'
  | 'Mean Reversion'
  | 'Momentum'
  | 'Multi-Timeframe Confluence';

export interface BacktestConfig {
  symbol: string;
  strategy: BacktestStrategyType;
  timeframe: Timeframe;
  initialCapital: number;
  feePct: number;
  slippageBps: number;
  spreadBps?: number;
  leverage?: number;
  fundingRatePer8hPct: number;
  riskPerTradePct: number;
  stopLossAtrMult: number;
  takeProfitRR: number;
  allowShort: boolean;
}

export interface BacktestTrade {
  entryTime: number;
  exitTime: number;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  exitPrice: number;
  pnlUsd: number;
  pnlPct: number;
  rMultiple: number;
  exitReason: 'TP' | 'SL' | 'LIQUIDATION' | 'EXIT_SIGNAL' | 'END_OF_DATA';
}

export interface WalkForwardValidation {
  inSampleTrades: number;
  outOfSampleTrades: number;
  inSampleWinRatePct: number;
  outOfSampleWinRatePct: number;
  inSampleExpectancyR: number;
  outOfSampleExpectancyR: number;
  degradationPct: number;
  robustnessVerdict: 'BỀN VỮNG' | 'SUY GIẢM NHẸ' | 'NGUY CƠ OVERFIT';
  validationMethod?: 'CHRONOLOGICAL_OOS_SPLIT_60_40';
  methodologyNote?: string;
}

export interface MonteCarloRiskSummary {
  simulations: number;
  p05ReturnPct: number;
  medianReturnPct: number;
  p95ReturnPct: number;
  p95MaxDrawdownPct: number;
  profitProbabilityPct: number;
  convergenceDeltaPct?: number;
}

export interface BacktestAssumptions {
  feeModel: string;
  feePctPerSide: number;
  slippageBps: number;
  spreadBps: number;
  fundingMode: 'SIMULATED_CONSTANT_8H' | 'DISABLED';
  fundingRatePer8hPct: number;
  maintenanceMarginRatePct: number;
  liquidationRule: string;
  sameBarCollisionRule: 'CONSERVATIVE_SL_FIRST';
  executionFillRule: 'NEXT_BAR_OPEN_WITH_COST';
  lookAheadProtection: true;
}

export type BacktestRegimeType = 'TRENDING_BULL' | 'TRENDING_BEAR' | 'SIDEWAYS_RANGE' | 'HIGH_VOLATILITY';

export interface BacktestRegimeStats {
  regime: BacktestRegimeType;
  trades: number;
  winRatePct: number;
  expectancyR: number;
  totalPnlUsd: number;
}

export interface BacktestResult {
  config: BacktestConfig;
  candleCount: number;
  startTime: number;
  endTime: number;
  totalReturnPct: number;
  netReturnUsd: number;
  finalCapital: number;
  winRatePct: number;
  profitFactor: number;
  sharpeRatio: number;
  sortinoRatio: number;
  calmarRatio?: number;
  maxDrawdownPct: number;
  avgWinPct: number;
  avgLossPct: number;
  expectancyR: number;
  totalTrades: number;
  longTrades: number;
  longWinRatePct: number;
  shortTrades: number;
  shortWinRatePct: number;
  maxConsecutiveLosses: number;
  exposurePct: number;
  totalFeesPaidUsd: number;
  fundingPaidUsd?: number;
  fundingIntervalsCharged?: number;
  sameBarCollisionCount?: number;
  liquidationsCount?: number;
  sampleSufficiency: 'SUFFICIENT' | 'INSUFFICIENT_SAMPLE';
  regimePerformance: BacktestRegimeStats[];
  equityCurve: Array<{ time: number; equity: number; drawdownPct: number }>;
  trades: BacktestTrade[];
  auditWarnings: string[];
  assumptions?: BacktestAssumptions;
  walkForward?: WalkForwardValidation;
  monteCarlo?: MonteCarloRiskSummary;
  riskOfRuinPct?: number;
  avgHoldingHours?: number;
  parameterSensitivity?: Array<{
    stopLossAtrMult: number;
    takeProfitRR: number;
    totalReturnPct: number;
    profitFactor: number;
    maxDrawdownPct: number;
    totalTrades: number;
  }>;
  strategyComparison?: Array<{
    strategy: BacktestStrategyType;
    totalTrades: number;
    winRatePct: number;
    totalReturnPct: number;
    profitFactor: number;
    maxDrawdownPct: number;
    sharpeRatio: number;
  }>;
}

export interface PortfolioPosition {
  id: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  quantity: number;
  leverage: number;
  stopLoss: number;
  takeProfit: number;
  openedAt: number;
}

export type PriceAlertCondition = 'ABOVE' | 'BELOW' | 'CROSS_ENTRY_ZONE';
export type PriceAlertRuleStatus = 'ACTIVE' | 'TRIGGERED' | 'PAUSED';

export interface PriceAlertRule {
  id: string;
  symbol: string;
  condition: PriceAlertCondition;
  targetPrice: number;
  zoneMin?: number;
  zoneMax?: number;
  note?: string;
  suggestedSide?: 'LONG' | 'SHORT';
  repeatMode: 'ONCE' | 'RECURRING';
  pushEnabled: boolean;
  status: PriceAlertRuleStatus;
  createdPrice: number;
  lastCheckedPrice?: number;
  triggeredAt?: number;
  triggeredPrice?: number;
  triggerCount: number;
  createdAt: number;
}

export interface AlertEvent {
  id: string;
  type:
    | 'BTC_BREAKOUT'
    | 'BTC_BREAKDOWN'
    | 'HIGH_VOLATILITY'
    | 'FUNDING_EXTREME'
    | 'LIQUIDITY_SWEEP'
    | 'SIGNAL_CONFIRMATION'
    | 'TP_HIT'
    | 'SL_HIT'
    | 'RISK_VETO'
    | 'DATA_ERROR'
    | 'PRICE_THRESHOLD'
    | 'ENTRY_ZONE_HIT'
    | 'EARLY_WARNING'
    | 'LIQUIDITY_ANOMALY';
  priority: 'KHẨN CẤP' | 'CAO' | 'TRUNG BÌNH' | 'THẤP' | 'THÔNG TIN';
  symbol: string;
  title: string;
  message: string;
  timestamp: number;
  acknowledged: boolean;
  ruleId?: string;
  targetPrice?: number;
  suggestedSide?: 'LONG' | 'SHORT';
}

export interface ScannerRow {
  ticker: MarketTicker;
  trend1h: 'TĂNG' | 'GIẢM' | 'ĐI NGANG';
  rsi14: number;
  volatilityPct: number;
  breakoutScore: number;
  momentumScore: number;
  liquidityScore: number;
  preliminaryBias: 'LONG' | 'SHORT' | 'WAIT';
  confidenceEstimate: number;
  riskFlag: 'THẤP' | 'TRUNG BÌNH' | 'CAO';
  marketCapUsd?: number;
  marketCapRank?: number;
  atr1hPct?: number;
  priceStdDev24hPct?: number;
  volatilitySource?: 'KLINE_EXACT' | 'RANGE_ESTIMATE';
  hurstExponent?: number;
  hurstRegime?: 'TRENDING_PERSISTENT' | 'RANDOM_WALK' | 'MEAN_REVERTING';
  signalClarityScore?: number;
  kalmanZScore?: number;
  halfKellyPct?: number;
  coinQuality?: CoinQualityAssessment;
}

export type PaperOrderType = 'MARKET' | 'LIMIT';

export type PaperOrderStatus =
  | 'PENDING'
  | 'OPEN'
  | 'PARTIAL_TP1'
  | 'CLOSED_TP'
  | 'CLOSED_SL'
  | 'CLOSED_MANUAL'
  | 'LIQUIDATED'
  | 'CANCELLED';

export interface PaperOrderEvent {
  time: number;
  label: string;
  price: number;
}

export interface PaperOrder {
  orderId: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  orderType: PaperOrderType;
  status: PaperOrderStatus;
  leverage: number;
  initialQuantity: number;
  remainingQuantity: number;
  limitPrice?: number;
  entryPrice: number;
  markPrice: number;
  stopLoss: number;
  originalStopLoss: number;
  takeProfit1?: number;
  takeProfit2: number;
  trailingStopPct?: number;
  autoBreakeven: boolean;
  breakevenMoved: boolean;
  tp1Filled: boolean;
  peakFavorablePrice: number;
  marginUsedUsd: number;
  feesPaidUsd: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  unrealizedRoePct: number;
  liquidationPrice: number;
  mfePct: number;
  maePct: number;
  rMultiple: number;
  exitPrice?: number;
  exitReason?: string;
  signalId?: string;
  createdAt: number;
  filledAt?: number;
  closedAt?: number;
  events: PaperOrderEvent[];
}

export interface PaperAccountState {
  balanceUsd: number;
  initialBalanceUsd: number;
  orders: PaperOrder[];
}

export interface VolatilityForecastPoint {
  hourOffset: number; // -24 .. 0 for historical, 0 .. +24 for forecast
  timestamp: number;
  kind: 'HISTORICAL' | 'FORECAST';
  volatilityPct: number;
  lowerBandPct?: number;
  upperBandPct?: number;
  price?: number;
}

export type VolatilityForecastRegime = 'NÉN BIẾN ĐỘNG' | 'BÌNH THƯỜNG' | 'BIẾN ĐỘNG CAO' | 'BÙNG NỔ';

export interface VolatilityForecastResult {
  symbol: string;
  currentPrice: number;
  generatedAt: number;
  currentVolPct: number;
  historicalAvgVolPct: number;
  avgForecastVolPct: number;
  peak24hVolPct: number;
  peakHourOffset: number;
  min24hVolPct: number;
  regimeLabel: VolatilityForecastRegime;
  sourceMode: 'GEMINI_AI_HYBRID' | 'QUANT_EWMA_BASELINE';
  modelName: string;
  aiRationaleVi: string;
  drivers: string[];
  historicalSeries: VolatilityForecastPoint[];
  forecastSeries: VolatilityForecastPoint[];
  dataQuality: {
    candlesUsed: number;
    source: string;
    isStale: boolean;
  };
}

export interface MarketHeatmapCoin {
  id: string;
  symbol: string; // e.g. 'BTC'
  pairSymbol: string; // e.g. 'BTCUSDT'
  name: string; // e.g. 'Bitcoin'
  marketCapRank: number;
  marketCapUsd: number;
  price: number;
  priceChange24hPct: number;
  volume24hUsd: number;
  isTradeablePair: boolean;
  exchangeSource?: string;
}

export interface MarketHeatmapResponse {
  coins: MarketHeatmapCoin[];
  fetchedAt: number;
  source: string;
  dataQuality: DataQualityReport;
}

export type PriceForecastBias =
  | 'TĂNG GIÁ (BULLISH)'
  | 'GIẢM GIÁ (BEARISH)'
  | 'TRUNG TÍNH (SIDEWAYS)';

export interface PriceForecastPoint {
  stepIndex: number; // negative/0 for historical candles, 0..+horizon for forecast
  timestamp: number;
  kind: 'HISTORICAL' | 'FORECAST';
  price: number;
  lowerBand?: number;
  upperBand?: number;
  bullScenarioPrice?: number;
  bearScenarioPrice?: number;
}

export interface PriceForecastResult {
  symbol: string;
  timeframe: Timeframe;
  horizonSteps: number;
  currentPrice: number;
  generatedAt: number;
  expectedTargetPrice: number;
  expectedChangePct: number;
  upperTargetPrice: number;
  lowerTargetPrice: number;
  keySupport: number;
  keyResistance: number;
  biasLabel: PriceForecastBias;
  confidenceScore: number;
  sourceMode: 'GEMINI_AI_AGENT' | 'QUANT_KALMAN_BASELINE';
  agentTitle: string;
  modelName: string;
  aiRationaleVi: string;
  catalysts: string[];
  risks: string[];
  historicalSeries: PriceForecastPoint[];
  forecastSeries: PriceForecastPoint[];
  dataQuality: {
    candlesUsed: number;
    source: string;
    isStale: boolean;
  };
}

export type MarketSentimentTier =
  | 'SỢ HÃI CỰC ĐỘ'
  | 'SỢ HÃI'
  | 'TRUNG TÍNH'
  | 'THAM LAM'
  | 'THAM LAM CỰC ĐỘ';

export interface SentimentPillarScore {
  id: string;
  labelVi: string;
  score: number;
  signalVi: string;
  status: 'TÍCH CỰC' | 'TRUNG TÍNH' | 'CẢNH BÁO';
}

export interface MarketSentimentAnalysis {
  compositeScore: number;
  officialFearGreedValue: number | null;
  officialFearGreedLabel: string;
  tierLabel: MarketSentimentTier;
  newsSentimentScore: number;
  positiveNewsCount: number;
  negativeNewsCount: number;
  neutralNewsCount: number;
  pillars: SentimentPillarScore[];
  sourceMode: 'GEMINI_AI_SENTIMENT' | 'QUANT_SENTIMENT_BASELINE';
  modelName: string;
  generatedAt: number;
  aiSummaryVi: string;
  newsDrivers: string[];
  tacticalGuidanceVi: string;
}

export type Volatility24hRegime =
  | 'NÉN BIẾN ĐỘNG'
  | 'ỔN ĐỊNH'
  | 'BIẾN ĐỘNG CAO'
  | 'BÙNG NỔ';

export interface CoinVolatility24hStat {
  symbol: string;
  baseAsset: string;
  currentPrice: number;
  meanPrice24h: number;
  priceStdDevUsd: number;
  priceStdDevPct: number;
  returnStdDevPct: number;
  annualizedVolPct: number;
  range24hPct: number;
  priceChange24hPct: number;
  volume24hQuote: number;
  zScoreFromMean: number;
  regime: Volatility24hRegime;
  candlesCount: number;
}

export interface MarketVolatility24hSummary {
  coins: CoinVolatility24hStat[];
  avgStdDevPct: number;
  mostVolatile: CoinVolatility24hStat | null;
  mostStable: CoinVolatility24hStat | null;
  highVolCount: number;
  generatedAt: number;
  source: string;
}

export type CorrelationWindow = '24h' | '7d' | '30d';

export type CorrelationRegime =
  | 'ĐỒNG PHA RẤT MẠNH'
  | 'ĐỒNG PHA'
  | 'TRUNG TÍNH'
  | 'PHÂN KỲ'
  | 'NGHỊCH PHA';

export interface CorrelationMatrixAsset {
  symbol: string;
  baseAsset: string;
  price: number;
  priceChange24hPct: number;
  volume24hQuote: number;
  avgCorrelation: number;
}

export interface CorrelationMatrixCell {
  xIndex: number;
  yIndex: number;
  rowSymbol: string;
  rowAsset: string;
  colSymbol: string;
  colAsset: string;
  correlation: number;
  samplePairs: number;
  regime: CorrelationRegime;
  isDiagonal: boolean;
}

export interface CorrelationClusterGroup {
  id: string;
  label: string;
  tone: 'emerald' | 'cyan' | 'amber' | 'rose';
  assets: string[];
  avgInternalCorr: number;
  summaryVi: string;
}

export interface CorrelationMatrixSummary {
  window: CorrelationWindow;
  assets: CorrelationMatrixAsset[];
  cells: CorrelationMatrixCell[];
  strongestPair: {
    pairLabel: string;
    a: string;
    b: string;
    correlation: number;
  } | null;
  weakestPair: {
    pairLabel: string;
    a: string;
    b: string;
    correlation: number;
  } | null;
  avgMarketCorrelation: number;
  strongPairsCount: number;
  totalOffDiagonalPairs: number;
  clusters: CorrelationClusterGroup[];
  generatedAt: number;
  source: string;
}

export type OnChainWhalePattern =
  | 'PHÂN PHỐI / RÚT HÀNG LOẠT'
  | 'GOM VÍ LẠNH (CONSOLIDATION)'
  | 'CHUYỂN KHOẢN CÁ VOI';

export interface OnChainWhaleTransfer {
  txid: string;
  shortHash: string;
  btcAmount: number;
  usdValue: number;
  vinCount: number;
  voutCount: number;
  feeSats: number;
  blockHeight: number | null;
  timestamp: number;
  pattern: OnChainWhalePattern;
  explorerUrl: string;
}

export interface ExchangeTakerFlowPoint {
  timestamp: number;
  timeLabel: string;
  buyUsd: number;
  sellUsd: number;
  netFlowUsd: number;
  buySellRatio: number;
}

export interface StablecoinSupplyMetric {
  symbol: string;
  circulatingUsd: number;
  change24hUsd: number;
  change7dUsd: number;
}

export interface OnChainNetworkPulse {
  latestBlockHeight: number | null;
  latestBlockTxCount: number | null;
  latestBlockPool: string | null;
  mempoolTxCount: number | null;
  mempoolVsizeMb: number | null;
  fastestFeeSat: number | null;
  hashrateEh: number | null;
  onChainTx24h: number | null;
  estimatedBtcSent24h: number | null;
}

export type OnChainFlowRegime =
  | 'TÍCH LŨY RÒNG'
  | 'CÂN BẰNG DÒNG TIỀN'
  | 'ÁP LỰC BÁN / NẠP SÀN';

export interface OnChainFlowSummary {
  btcPriceUsd: number;
  exchangeFlowRatio: number;
  netExchangeFlow24hUsd: number;
  buyFlow24hUsd: number;
  sellFlow24hUsd: number;
  outflowDemandPct: number;
  inflowSupplyPct: number;
  stablecoinTotalUsd: number;
  stablecoinNet24hUsd: number;
  stablecoinNet7dUsd: number;
  stablecoins: StablecoinSupplyMetric[];
  whaleTransfers: OnChainWhaleTransfer[];
  whaleTotalBtc: number;
  whaleTotalUsd: number;
  hourlyFlowSeries: ExchangeTakerFlowPoint[];
  networkPulse: OnChainNetworkPulse;
  flowRegime: OnChainFlowRegime;
  tradingDecisionVi: string;
  provenanceNote: string;
  generatedAt: number;
  source: string;
  dataAvailable?: boolean;
}

export type MacroAssetCategory = 'FX_INDEX' | 'YIELD' | 'EQUITY' | 'SPOT_ETF';

export type MacroQuoteUnit = 'INDEX_POINTS' | 'PERCENT_YIELD' | 'USD' | 'UNKNOWN';
export type MacroFreshnessStatus = 'LIVE' | 'STALE' | 'UNAVAILABLE';

export interface MacroAssetQuote {
  symbol: string;
  nameVi: string;
  category: MacroAssetCategory;
  price: number | null;
  change1dPct: number | null;
  change5dPct: number | null;
  change1dBps?: number | null;
  unit?: MacroQuoteUnit;
  rawUnit?: string;
  freshnessStatus?: MacroFreshnessStatus;
  verified?: boolean;
  marketTimeMs?: number | null;
  volume: number | null;
  dollarVolumeUsd: number | null;
  available: boolean;
  source: string;
  updatedAt: number;
}

export type MacroRegimeLabel =
  | 'HỖ TRỢ TĂNG TRƯỞNG (RISK-ON)'
  | 'TRUNG TÍNH VĨ MÔ'
  | 'THẮT CHẶT THANH KHOẢN (RISK-OFF)'
  | 'CHƯA ĐỦ DỮ LIỆU VĨ MÔ';

export type EtfFlowVerdict =
  | 'RỔ ETF TĂNG GIÁ THỨ CẤP'
  | 'RỔ ETF ĐI NGANG THỨ CẤP'
  | 'RỔ ETF GIẢM GIÁ THỨ CẤP'
  | 'CHƯA KẾT NỐI ETF';

export interface EtfCreationRedemptionFlowMetric {
  status: 'UNAVAILABLE';
  netSharesDelta: null;
  netFlowUsd: null;
  source: string;
  verified: false;
}

export interface EtfNetInflowOutflowMetric {
  status: 'UNAVAILABLE';
  netInflowUsd: null;
  noteVi: string;
  verified: false;
}

export interface EtfNetInflowsMetric {
  status: 'AVAILABLE' | 'UNAVAILABLE';
  netInflowUsd: number | null;
  noteVi: string;
  verified: boolean;
}

export interface EtfNetOutflowsMetric {
  status: 'AVAILABLE' | 'UNAVAILABLE';
  netOutflowUsd: number | null;
  noteVi: string;
  verified: boolean;
}

export interface EtfAumMetric {
  status: 'AVAILABLE' | 'UNAVAILABLE';
  aumUsd: number | null;
  noteVi: string;
  verified: boolean;
}

export interface MacroContextSummary {
  dataAvailable: boolean;
  sourcesAvailableCount: number;
  macroRegime: MacroRegimeLabel;
  macroScore: number; // 0..100 (50 neutral; >=62 tailwind; <=38 headwind)
  dxy: MacroAssetQuote | null;
  us10y: MacroAssetQuote | null;
  sp500: MacroAssetQuote | null;
  treasuryAvgBillRatePct: number | null;
  etfProxies: MacroAssetQuote[];
  /** 1. Secondary-market aggregate share volume across reported ETFs */
  etfTotalShareVolume?: number;
  /** 2. Secondary-market aggregate dollar volume = SUM(price * shareVolume) */
  etfTotalDollarVolumeUsd: number;
  /** 1. Dollar-volume-weighted secondary-market 1D share price performance (%) */
  etfWeightedChange1dPct: number;
  /** Honest secondary-market price verdict — never claims primary creation/redemption net inflow */
  etfFlowVerdictVi: EtfFlowVerdict;
  /** Primary issuer creation/redemption net shares & USD flow (honestly UNAVAILABLE unless issuer/Farside/SoSoValue feed exists) */
  etfCreationRedemptionFlow?: EtfCreationRedemptionFlowMetric;
  /** Primary ETF Net Inflow / Outflow USD (honestly UNAVAILABLE from Yahoo Finance OHLCV) */
  etfNetInflowOutflow?: EtfNetInflowOutflowMetric;
  /** 3. Primary ETF Net Inflows (USD) — separated explicitly from secondary volume */
  etfNetInflows?: EtfNetInflowsMetric;
  /** 4. Primary ETF Net Outflows (USD) — separated explicitly from secondary volume */
  etfNetOutflows?: EtfNetOutflowsMetric;
  /** 5. Primary ETF Assets Under Management (AUM USD) — UNAVAILABLE without verified issuer NAV/holdings feed */
  etfAssetsUnderManagement?: EtfAumMetric;
  liquidityHeadwindVi: string;
  agentStance: 'LONG' | 'SHORT' | 'WAIT';
  agentConfidence: number;
  agentThesisVi: string;
  generatedAt: number;
  source: string;
}

export interface CvdBarPoint {
  time: number;
  timeLabel: string;
  spotBarDeltaUsd: number;
  perpBarDeltaUsd: number;
  spotCvdUsd: number;
  perpCvdUsd: number;
  cvdGapUsd: number;
  close: number;
}

export type CvdDivergenceRegime =
  | 'TÍCH LŨY SPOT DẪN DẮT'
  | 'KÉO PHÁI SINH (SHORT SQUEEZE)'
  | 'PHÂN PHỐI SPOT ÂM THẦM'
  | 'ĐỒNG THUẬN BÁN RÒNG'
  | 'CÂN BẰNG';

export interface CvdDivergenceSummary {
  available: boolean;
  spotSource: string;
  perpSource: string;
  spotCvdUsd: number;
  perpCvdUsd: number;
  cvdGapUsd: number;
  spotSlopePct: number;
  perpSlopePct: number;
  priceChangeWindowPct: number;
  regime: CvdDivergenceRegime;
  convictionDelta: number;
  verdictVi: string;
  series: CvdBarPoint[];
}

export type LiquidationSide = 'SHORT_LIQ' | 'LONG_LIQ';
export type LeverageTier = '100x' | '50x' | '25x' | '10x';

export interface LiquidationCluster {
  id: string;
  side: LiquidationSide;
  price: number;
  bandMin: number;
  bandMax: number;
  estimatedUsd: number;
  leverageTier: LeverageTier;
  distancePct: number;
  intensityScore: number; // 0..100
  labelVi: string;
}

export interface LiquidationClusterMap {
  available: boolean;
  currentPrice: number;
  openInterestUsd: number | null;
  longShortRatio: number | null;
  fundingRate: number | null;
  clusters: LiquidationCluster[];
  nearestShortCluster: LiquidationCluster | null;
  nearestLongCluster: LiquidationCluster | null;
  dominantMagnetSide: 'SHORT_LIQ' | 'LONG_LIQ' | 'CÂN BẰNG';
  shortLiqTotalUsd: number;
  longLiqTotalUsd: number;
  imbalanceRatio: number;
  magnetSummaryVi: string;
  source: string;
}

export interface CvdAndLiquidationOverview {
  cvd: CvdDivergenceSummary;
  liquidation: LiquidationClusterMap;
  generatedAt: number;
}

export interface RadarSignalCandidate {
  signal: TradingSignal;
  cvdRegime?: CvdDivergenceRegime | null;
  cvdSpreadUsd?: number | null;
  dominantMagnetSide?: LiquidationClusterMap['dominantMagnetSide'] | null;
  macroScore?: number | null;
  distanceToEntryPct: number;
  inEntryZone: boolean;
  convictionRankScore: number;
  setupTagVi: string;
}

export type CoinQualityVerdict = 'ĐẠT CHUẨN' | 'CẢNH BÁO RỦI RO' | 'COIN RÁC';

export type JunkCoinFlag =
  | 'TOKEN ĐÒN BẨY'
  | 'WRAPPED / CLONE'
  | 'ĐƠN SÀN (THIẾU ĐỒNG THUẬN)'
  | 'LỆCH GIÁ ĐA SÀN'
  | 'NGOÀI TOP 250 VỐN HÓA'
  | 'VỐN HÓA SIÊU NHỎ'
  | 'NGHI VẤN WASH TRADING'
  | 'XOAY VÒNG VỐN BẤT THƯỜNG'
  | 'THANH KHOẢN MỎNG'
  | 'SPREAD GIÃN RỘNG'
  | 'SỔ LỆNH MỎNG'
  | 'BIẾN ĐỘNG PUMP & DUMP'
  | 'NẾN CHẾT / THIẾU GIAO DỊCH'
  | 'KHÔNG CÓ PHÁI SINH KIỂM CHỨNG'
  | 'FUNDING BẤT THƯỜNG';

export interface CoinQualityAssessment {
  score: number; // 0..100
  verdict: CoinQualityVerdict;
  isJunk: boolean;
  flags: JunkCoinFlag[];
  reasonsVi: string[];
  turnoverRatioPct: number | null;
  metrics: {
    consensusSources: number;
    crossExchangeSpreadBps: number;
    spreadPct: number;
    range24hPct: number;
    volume24hQuote: number;
    marketCapUsd?: number;
    marketCapRank?: number;
    hasDerivatives: boolean;
    deadCandlePct?: number;
  };
}

export interface LiveSignalRadarResponse {
  timeframe: Timeframe;
  generatedAt: number;
  scanLatencyMs: number;
  pairsScanned: number;
  junkFilteredCount?: number;
  junkFilteredSymbols?: string[];
  actionableCount: number;
  waitCount: number;
  vetoedCount: number;
  macroScore: number | null;
  macroRegime: string | null;
  candidates: RadarSignalCandidate[];
  dataQuality?: DataQualityReport;
}

export type OrderBookWallClassification =
  | 'REAL_ABSORPTION'
  | 'PERSISTENT_WALL'
  | 'SPOOFING_SUSPECT'
  | 'FRESH_WALL';

export interface PersistedLiquidityWall {
  side: 'BID' | 'ASK';
  price: number;
  notionalUsd: number;
  peakNotionalUsd: number;
  distancePct: number;
  concentrationRatio: number;
  persistencePct: number;
  seenCount: number;
  totalSnapshots: number;
  classification: OrderBookWallClassification;
  priceTouched: boolean;
  statusNoteVi: string;
}

export interface OrderBookWallPersistenceReport {
  available: boolean;
  snapshotCount: number;
  observationSpanSec: number;
  absorptionScore: number; // 0..100
  spoofingRiskScore: number; // 0..100
  dominantVerdict:
    | 'HẤP THỤ THẬT'
    | 'TƯỜNG BỀN VỮNG'
    | 'NGHI VẤN SPOOFING'
    | 'ĐANG QUAN SÁT L2';
  spoofAlertVi: string;
  trackedBidWalls: PersistedLiquidityWall[];
  trackedAskWalls: PersistedLiquidityWall[];
  spoofingEventsCount: number;
}

export interface LiquiditySweepDetection {
  detected: boolean;
  direction: 'BULLISH_REVERSAL' | 'BEARISH_REVERSAL' | 'NONE';
  strengthScore: number; // 0..100
  sweptLevelPrice: number;
  wickExtremePrice: number;
  wickRecoveryPct: number;
  candleTime: number;
  barsAgo: number;
  oiClusterMatched: string | null;
  cvdConfirmed: boolean;
  l2AbsorptionConfirmed: boolean;
  spoofingConflict: boolean;
  invalidationPrice: number;
  verdictVi: string;
}

export interface PortfolioAssetExposureBreakdown {
  symbol: string;
  baseAsset: string;
  side: 'LONG' | 'SHORT';
  source: 'PORTFOLIO' | 'PAPER';
  notionalUsd: number;
  signedNotionalUsd: number;
  btcBeta: number;
  betaSource: 'OLS_KLINE' | 'SCANNER_PROXY';
  btcEquivalentUsd: number;
  assetDailyVolPct: number;
}

export interface PortfolioStressScenario {
  id: string;
  labelVi: string;
  labelEn: string;
  btcShockPct: number;
  estimatedPortfolioPnlUsd: number;
  estimatedPortfolioPctOfEquity: number;
  postHedgePnlUsd: number;
}

export interface HedgeOrderRecommendation {
  needed: boolean;
  hedgeSymbol: string;
  side: 'LONG' | 'SHORT';
  hedgeRatioPct: number;
  leverage: number;
  hedgeNotionalUsd: number;
  hedgeQuantity: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  requiredMarginUsd: number;
  macroRationaleVi: string;
  macroRationaleEn: string;
  projectedNetBetaAfterUsd: number;
  projectedVar95AfterUsd: number;
  projectedVarReductionPct: number;
}

export interface PortfolioVarHedgeAnalysis {
  accountEquityUsd: number;
  portfolioLegsCount: number;
  paperLegsCount: number;
  grossNotionalUsd: number;
  netDirectionalNotionalUsd: number;
  btcBetaNetExposureUsd: number;
  btcBetaLeverageRatio: number;
  dailyVar95Usd: number;
  dailyVar95Pct: number;
  dailyVar99Usd: number;
  dailyVar99Pct: number;
  dailyCvar95Usd: number;
  dailyCvar95Pct: number;
  portfolioAnnualizedVolPct: number;
  varMethod: 'HISTORICAL_EMPIRICAL' | 'PARAMETRIC_VARIANCE';
  sampleBarsCount: number;
  tailRiskStatus: 'AN TOÀN' | 'CẦN PHÒNG HỘ' | 'RỦI RO ĐUÔI CAO';
  btcPriceUsd: number;
  macroScore: number | null;
  macroRegime: string | null;
  assetBreakdown: PortfolioAssetExposureBreakdown[];
  stressScenarios: PortfolioStressScenario[];
  recommendation: HedgeOrderRecommendation;
  generatedAt: number;
}

export type VenueName = 'Binance' | 'Bybit' | 'OKX';

export type EarlyAlphaImpulseType =
  | 'PRE_BREAKOUT_EXPANSION'
  | 'SHORT_SQUEEZE_COIL'
  | 'STEALTH_SPOT_ACCUMULATION'
  | 'CROWDED_CONTANGO'
  | 'DISTRIBUTION_FLUSH'
  | 'CROSS_VENUE_DIVERGENCE';

export interface EarlyAlphaOpportunity {
  symbol: string;
  baseAsset: string;
  price: number;
  priceChange24hPct: number;
  volume24hQuote: number;
  impulseType: EarlyAlphaImpulseType;
  bias: 'LONG' | 'SHORT' | 'NEUTRAL';
  earlyScore: number;
  velocity1mPct: number | null;
  basisBps: number | null;
  fundingRatePct: number | null;
  idiosyncraticAlphaPct: number;
  rangeCompressionPct: number;
  consensusSources: number;
  crossExchangeSpreadBps: number;
  leadVenue: VenueName | null;
  isAnomalyGuarded: boolean;
  isPreCloseNonActionable: true;
  rationaleVi: string;
  rationaleEn: string;
}

export interface EarlyAlphaSnapshot {
  generatedAt: number;
  btcChange24hPct: number;
  activeLiveVenues: VenueName[];
  avgCrossSpreadBps: number;
  medianLatencyMs: number;
  opportunities: EarlyAlphaOpportunity[];
  telemetryNoteVi: string;
  telemetryNoteEn: string;
}

export type MarketTrendHorizon = '4H' | '24H' | '72H' | '7D';

export type MarketTrendBias = 'BULLISH' | 'BEARISH' | 'NEUTRAL';

export type MarketTrendRegimePhase =
  | 'TREND_CONTINUATION'
  | 'BREAKOUT_EXPANSION'
  | 'MEAN_REVERSION'
  | 'LIQUIDATION_SQUEEZE'
  | 'CONSOLIDATION_RANGE';

export interface TrendFactorAttribution {
  id: string;
  labelVi: string;
  labelEn: string;
  score: number; // -100 .. +100
  weightPct: number;
  contribution: number;
  readingText: string;
  status: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
}

export interface TrendHorizonPoint {
  stepIndex: number; // <= 0 for historical, >= 0 for forecast (0 = live anchor)
  timestamp: number;
  kind: 'HISTORICAL' | 'FORECAST';
  price: number; // historical actual or forecast base scenario
  emaBaseline?: number;
  bullPrice?: number;
  bearPrice?: number;
  upperSigma1?: number;
  lowerSigma1?: number;
  upperSigma2?: number;
  lowerSigma2?: number;
}

export interface TrendWalkForwardValidation {
  status: 'CALIBRATED' | 'INSUFFICIENT_SAMPLE';
  sampleCount: number;
  hitRatePct: number | null;
  brierScore: number | null;
  mapePct: number | null;
  evaluatedTimeframe: Timeframe;
  lookaheadBars: number;
  noteVi: string;
  noteEn: string;
}

export interface TrendTimeframeAlignment {
  timeframe: Timeframe;
  trendScore: number;
  rsi14: number;
  adx14: number;
  bias: MarketTrendBias;
  candlesCount: number;
}

export interface MarketTrendPredictionResult {
  symbol: string;
  baseAsset: string;
  horizon: MarketTrendHorizon;
  anchorTimeframe: Timeframe;
  currentPrice: number;
  generatedAt: number;
  liveUpdatedAt: number;
  predictedBias: MarketTrendBias;
  regimePhase: MarketTrendRegimePhase;
  compositeScore: number; // -100 .. +100
  confidenceScore: number; // 0 .. 100
  bullProbPct: number;
  bearProbPct: number;
  rangeProbPct: number;
  targetBasePrice: number;
  targetBullPrice: number;
  targetBearPrice: number;
  expectedDeltaPct: number;
  bullDeltaPct: number;
  bearDeltaPct: number;
  keySupport: number;
  keyResistance: number;
  invalidationPrice: number;
  invalidationDistancePct: number;
  hurstExponent: number;
  hurstRegime: AdvancedQuantMetrics['hurstRegime'];
  kalmanFairValue: number;
  kalmanZScore: number;
  signalClarityScore: number;
  annualizedVolPct: number;
  timeframeAlignment: TrendTimeframeAlignment[];
  factors: TrendFactorAttribution[];
  walkForward: TrendWalkForwardValidation;
  catalystsVi: string[];
  catalystsEn: string[];
  risksVi: string[];
  risksEn: string[];
  summaryVi: string;
  summaryEn: string;
  sourceMode: 'QUANT_ENSEMBLE_LIVE' | 'AI_HYBRID_QUANT';
  modelName: string;
  historicalSeries: TrendHorizonPoint[];
  forecastSeries: TrendHorizonPoint[];
  dataQuality: {
    source: string;
    candlesUsed: number;
    consensusSources: number;
    spreadBps: number;
    isStale: boolean;
  };
}

