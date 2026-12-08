import React, { useState, useEffect } from 'react';
import { DeviceList } from '../components/DeviceList';
import { LiveDeviceView } from '../components/LiveDeviceView';
import { DeviceControlPanel } from '../components/DeviceControlPanel';
import { DeviceLogPanel } from '../components/DeviceLogPanel';
import { ScreenInspectorPanel } from '../components/ScreenInspectorPanel';
import { ActionConsolePanel } from '../components/ActionConsolePanel';
import { TestRunnerPanel } from '../components/TestRunnerPanel';
import { Device, AdbStatus, DeviceLogItem, StreamInfo, StreamState } from '../types/device';
import { UIElement, ScreenModel, ElementMatchResult } from '../types/inspector';
import { Action, ActionResult } from '../types/action';
import { TestRunSession, TargetAppConfig, LinkIsolationMode } from '../types/runner';
import { RuntimeCredentials } from '../types/excel';
import { ScrollContainerInfo } from '../services/agent/scrollContainerAnalyzer';
import { Sliders, Scan, Terminal, PlaySquare, GripVertical } from 'lucide-react';

interface LiveStudioViewProps {
  devices: Device[];
  selectedDevice: Device | null;
  adbStatus: AdbStatus;
  isLoadingDevices: boolean;
  streamInfo: StreamInfo | null;
  streamStatus: StreamState;
  measuredFps: number;
  screenImage: string | null;
  isCapturing: boolean;
  isRecording: boolean;
  recordingSeconds: number;
  lastScreenshotPath: string | null;
  lastVideoPath: string | null;
  logs: DeviceLogItem[];
  isPerformingAction: boolean;
  engineerMode: boolean;
  // Test Run Session (V0.4.1)
  testRunSession?: TestRunSession | null;
  onStartTestExecution?: (resumeFromPending?: boolean, selectedIndices?: number[]) => void;
  onPauseTestExecution?: () => void;
  onResumeTestExecution?: () => void;
  onFinishTestExecution?: () => void;
  onStopTestExecution?: () => void;
  onSelectTestCase?: (index: number) => void;
  onRunSingleCase?: (index: number, mode?: 'APP_LINK' | 'DEEP_LINK' | 'BOTH' | 'AUTO') => void;
  onContinueAfterManualAuth?: () => void;
  onUpdateTargetApp?: (targetApp: TargetAppConfig) => void;
  onUpdateRuntimeCredentials?: (creds: RuntimeCredentials) => void;
  onUpdateIsolationMode?: (mode: LinkIsolationMode) => void;
  onRunLoginOnly?: () => void;
  // Screen Inspector props
  screenModel: ScreenModel | null;
  isInspecting: boolean;
  selectedElement: UIElement | null;
  hoveredElement: UIElement | null;
  showOverlay: boolean;
  searchResult: ElementMatchResult | null;
  // Action Engine (V0.2.1) props
  lastActionResult: ActionResult | null;
  actionHistory: ActionResult[];
  isExecutingAction: boolean;
  onExecuteAction: (action: Action) => void;
  onParseAndExecuteTurkish: (command: string) => void;
  onClearActionHistory: () => void;
  onRefreshDevices: () => void;
  onSelectDevice: (device: Device) => void;
  onTap: (x: number, y: number) => void;
  onSwipe: (x1: number, y1: number, x2: number, y2: number) => void;
  onSwipeDirection: (dir: 'UP' | 'DOWN' | 'LEFT' | 'RIGHT') => void;
  onInputText: (text: string) => void;
  onBack: () => void;
  onHome: () => void;
  onTakeScreenshot: () => void;
  onToggleRecording: () => void;
  onOpenEvidenceFolder: () => void;
  onClearLogs: () => void;
  onToggleEngineerMode: () => void;
  onFpsUpdate: (fps: number) => void;
  onStatusChange: (status: StreamState) => void;
  onAddLog: (msg: string, type?: 'info' | 'success' | 'warning' | 'error', action?: string) => void;
  onInspectScreen: () => void;
  onToggleOverlay: () => void;
  onSelectElement: (el: UIElement | null) => void;
  onHoverElement: (el: UIElement | null) => void;
  onSearchElement: (query: string) => void;
  onTapElement: (el: UIElement) => void;
  executionEngine?: 'E2E' | 'NATIVE';
  onSelectExecutionEngine?: (engine: 'E2E' | 'NATIVE') => void;
}

export const LiveStudioView: React.FC<LiveStudioViewProps> = ({
  devices,
  selectedDevice,
  adbStatus,
  isLoadingDevices,
  streamInfo,
  streamStatus,
  measuredFps,
  screenImage,
  isCapturing,
  isRecording,
  recordingSeconds,
  lastScreenshotPath,
  lastVideoPath,
  logs,
  isPerformingAction,
  engineerMode,
  testRunSession,
  onStartTestExecution,
  onPauseTestExecution,
  onResumeTestExecution,
  onFinishTestExecution,
  onStopTestExecution,
  onSelectTestCase,
  onRunSingleCase,
  onContinueAfterManualAuth,
  onUpdateTargetApp,
  onUpdateRuntimeCredentials,
  onUpdateIsolationMode,
  onRunLoginOnly,
  executionEngine,
  onSelectExecutionEngine,
  screenModel,
  isInspecting,
  selectedElement,
  hoveredElement,
  showOverlay,
  searchResult,
  lastActionResult,
  actionHistory,
  isExecutingAction,
  onExecuteAction,
  onParseAndExecuteTurkish,
  onClearActionHistory,
  onRefreshDevices,
  onSelectDevice,
  onTap,
  onSwipe,
  onSwipeDirection,
  onInputText,
  onBack,
  onHome,
  onTakeScreenshot,
  onToggleRecording,
  onOpenEvidenceFolder,
  onClearLogs,
  onToggleEngineerMode,
  onFpsUpdate,
  onStatusChange,
  onAddLog,
  onInspectScreen,
  onToggleOverlay,
  onSelectElement,
  onHoverElement,
  onSearchElement,
  onTapElement,
}) => {
  const [activeRightTab, setActiveRightTab] = useState<'runner' | 'action' | 'inspector' | 'controls'>(
    testRunSession ? 'runner' : 'action'
  );
  const [selectedScrollContainer, setSelectedScrollContainer] = useState<ScrollContainerInfo | null>(null);

  // Horizontal resizable right panel width
  const DEFAULT_RIGHT_WIDTH = 410; // slightly wider than 384 for comfortable test case reading
  const MIN_RIGHT_WIDTH = 320;
  const MAX_RIGHT_WIDTH = 750;

  const [rightPanelWidth, setRightPanelWidth] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('ai_mobile_runner_panel_width');
      if (saved) {
        const parsed = parseInt(saved, 10);
        if (!isNaN(parsed) && parsed >= MIN_RIGHT_WIDTH) return parsed;
      }
    } catch {}
    return DEFAULT_RIGHT_WIDTH;
  });

  const [isResizingRight, setIsResizingRight] = useState(false);

  const handleRightResizeMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizingRight(true);
  };

  const handleResetRightWidth = () => {
    setRightPanelWidth(DEFAULT_RIGHT_WIDTH);
    try {
      localStorage.setItem('ai_mobile_runner_panel_width', String(DEFAULT_RIGHT_WIDTH));
    } catch {}
  };

  useEffect(() => {
    if (!isResizingRight) return;

    const handleMouseMove = (e: MouseEvent) => {
      // Panel is on right side: new width = window.innerWidth - e.clientX
      const newWidth = window.innerWidth - e.clientX;
      const clamped = Math.max(MIN_RIGHT_WIDTH, Math.min(newWidth, MAX_RIGHT_WIDTH));
      setRightPanelWidth(clamped);
    };

    const handleMouseUp = () => {
      setIsResizingRight(false);
      setRightPanelWidth((current) => {
        try {
          localStorage.setItem('ai_mobile_runner_panel_width', String(current));
        } catch {}
        return current;
      });
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizingRight]);

  // If a test run session becomes available, switch to 'runner' view automatically
  useEffect(() => {
    if (testRunSession) {
      setActiveRightTab('runner');
    }
  }, [testRunSession]);

  return (
    <div className="flex flex-col h-full bg-[#0b0c10] overflow-hidden animate-fade-in">
      {/* 3-Column Studio Workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* LEFT: Connected Device List */}
        <DeviceList
          devices={devices}
          selectedDevice={selectedDevice}
          onSelectDevice={onSelectDevice}
          onRefresh={onRefreshDevices}
          isLoading={isLoadingDevices}
          adbStatus={adbStatus}
        />

        {/* CENTER: High-Performance Real Live Android Stream Viewport + Overlay */}
        <LiveDeviceView
          device={selectedDevice}
          streamInfo={streamInfo}
          streamStatus={streamStatus}
          measuredFps={measuredFps}
          screenImage={screenImage}
          isCapturing={isCapturing}
          isRecording={isRecording}
          recordingSeconds={recordingSeconds}
          elements={screenModel?.elements || []}
          selectedElement={selectedElement}
          hoveredElement={hoveredElement}
          selectedScrollContainer={selectedScrollContainer}
          showOverlay={showOverlay}
          onSelectElement={onSelectElement}
          onHoverElement={onHoverElement}
          onTapElement={onTapElement}
          onTap={onTap}
          onSwipe={onSwipe}
          onTakeScreenshot={onTakeScreenshot}
          onToggleRecording={onToggleRecording}
          onRefresh={onRefreshDevices}
          onFpsUpdate={onFpsUpdate}
          onStatusChange={onStatusChange}
          onDiagnosticLog={onAddLog}
          isPerformingAction={isPerformingAction}
        />

        {/* Horizontal Resize Handle (Drag left/right between Live Stream and Right Panel) */}
        <div
          onMouseDown={handleRightResizeMouseDown}
          onDoubleClick={handleResetRightWidth}
          title="Sağ paneli genişletmek/daraltmak için sürükleyin (Varsayılana dönmek için çift tıklayın)"
          className={`group relative w-2 bg-[#0b0c10] border-l border-[#303c4a] cursor-col-resize flex items-center justify-center transition-colors shrink-0 z-10 ${
            isResizingRight ? 'bg-[#66fcf1]/30 border-[#66fcf1]' : 'hover:bg-[#1f2833] hover:border-[#66fcf1]/60'
          }`}
        >
          <div className="flex flex-col items-center justify-center py-4 px-0.5 rounded bg-[#161a22] border border-[#303c4a] group-hover:border-[#66fcf1]/50 shadow-sm pointer-events-none">
            <GripVertical size={12} className={`transition-colors ${isResizingRight ? 'text-[#66fcf1]' : 'text-gray-500 group-hover:text-[#66fcf1]'}`} />
          </div>
        </div>

        {/* RIGHT: Tabbed Panel (Test Runner / Action Engine / Screen Inspector / Device Controls) */}
        <div
          style={{ width: `${rightPanelWidth}px` }}
          className={`flex flex-col h-full bg-[#161a22] border-l border-[#303c4a] shrink-0 ${
            isResizingRight ? 'select-none pointer-events-auto' : ''
          }`}
        >
          {/* Tab Selector Header */}
          <div className="flex border-b border-[#303c4a] bg-[#0b0c10] p-1.5 gap-1 overflow-x-auto shrink-0">
            {testRunSession ? (
              <button
                onClick={() => setActiveRightTab('runner')}
                className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-all whitespace-nowrap ${
                  activeRightTab === 'runner'
                    ? 'bg-[#1f2833] text-[#66fcf1] border border-[#66fcf1]/40 shadow-sm'
                    : 'text-[#8a95a5] hover:text-white'
                }`}
              >
                <PlaySquare size={13} className="text-[#66fcf1]" />
                <span>Test Runner</span>
              </button>
            ) : null}

            <button
              onClick={() => setActiveRightTab('inspector')}
              className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-all whitespace-nowrap ${
                activeRightTab === 'inspector'
                  ? 'bg-[#1f2833] text-[#66fcf1] border border-[#66fcf1]/30 shadow-sm'
                  : 'text-[#8a95a5] hover:text-white'
              }`}
            >
              <Scan size={13} />
              <span>Inspector</span>
              {screenModel && (
                <span className="text-[9px] font-mono px-1 bg-[#66fcf1]/20 text-[#66fcf1] rounded">
                  {screenModel.elementCount}
                </span>
              )}
            </button>

            <button
              onClick={() => setActiveRightTab('controls')}
              className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-all whitespace-nowrap ${
                activeRightTab === 'controls'
                  ? 'bg-[#1f2833] text-[#66fcf1] border border-[#66fcf1]/30 shadow-sm'
                  : 'text-[#8a95a5] hover:text-white'
              }`}
            >
              <Sliders size={13} />
              <span>Kontroller</span>
            </button>

            <button
              onClick={() => setActiveRightTab('action')}
              className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-all whitespace-nowrap ${
                activeRightTab === 'action'
                  ? 'bg-[#1f2833] text-[#66fcf1] border border-[#66fcf1]/30 shadow-sm'
                  : 'text-[#8a95a5] hover:text-white'
              }`}
              title="Gelişmiş Geliştirici Aksiyon Konsolu"
            >
              <Terminal size={13} />
              <span>Action Console</span>
            </button>
          </div>

          {/* Active Tab View */}
          <div className="flex-1 min-h-0 overflow-hidden">
            {activeRightTab === 'runner' && testRunSession ? (
              <TestRunnerPanel
                session={testRunSession}
                onStartExecution={onStartTestExecution}
                onPauseExecution={onPauseTestExecution}
                onResumeExecution={onResumeTestExecution}
                onFinishExecution={onFinishTestExecution}
                onStopExecution={onStopTestExecution}
                onSelectCase={onSelectTestCase}
                onRunSingleCase={onRunSingleCase}
                onContinueAfterManualAuth={onContinueAfterManualAuth}
                onUpdateTargetApp={onUpdateTargetApp}
                onUpdateRuntimeCredentials={onUpdateRuntimeCredentials}
                onUpdateIsolationMode={onUpdateIsolationMode}
                onSwitchToEngineerMode={() => setActiveRightTab('action')}
                executionEngine={executionEngine}
                onSelectExecutionEngine={onSelectExecutionEngine}
                onRunLoginOnly={onRunLoginOnly}
              />
            ) : activeRightTab === 'action' ? (
              <ActionConsolePanel
                lastActionResult={lastActionResult}
                actionHistory={actionHistory}
                isExecutingAction={isExecutingAction}
                onExecuteAction={onExecuteAction}
                onParseAndExecuteTurkish={onParseAndExecuteTurkish}
                onClearHistory={onClearActionHistory}
              />
            ) : activeRightTab === 'inspector' ? (
              <ScreenInspectorPanel
                screenModel={screenModel}
                deviceId={selectedDevice?.id}
                isInspecting={isInspecting}
                selectedElement={selectedElement}
                hoveredElement={hoveredElement}
                selectedScrollContainer={selectedScrollContainer}
                showOverlay={showOverlay}
                searchResult={searchResult}
                isPerformingAction={isPerformingAction}
                onInspectScreen={onInspectScreen}
                onToggleOverlay={onToggleOverlay}
                onSelectElement={onSelectElement}
                onSelectScrollContainer={setSelectedScrollContainer}
                onHoverElement={onHoverElement}
                onSearchElement={onSearchElement}
                onTapElement={onTapElement}
              />
            ) : (
              <DeviceControlPanel
                device={selectedDevice}
                isRecording={isRecording}
                recordingSeconds={recordingSeconds}
                lastScreenshotPath={lastScreenshotPath}
                lastVideoPath={lastVideoPath}
                onTakeScreenshot={onTakeScreenshot}
                onToggleRecording={onToggleRecording}
                onBack={onBack}
                onHome={onHome}
                onInputText={onInputText}
                onSwipeDirection={onSwipeDirection}
                onOpenEvidenceFolder={onOpenEvidenceFolder}
                isPerformingAction={isPerformingAction}
              />
            )}
          </div>
        </div>
      </div>

      {/* BOTTOM: Execution & Device Logs Timeline */}
      <DeviceLogPanel
        logs={logs}
        onClearLogs={onClearLogs}
        engineerMode={engineerMode}
        onToggleEngineerMode={onToggleEngineerMode}
      />
    </div>
  );
};
