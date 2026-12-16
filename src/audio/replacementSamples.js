// 本文件由 scripts/gen-audio-replacement-manifest.mjs 自动生成，请勿手改。
// 重新生成：node scripts/gen-audio-replacement-manifest.mjs（prebuild 自动跑）
// 只含已落盘文件；缺一个就少一行，AudioEngine 继续用同名 SFX 合成兜底。
export const REPLACEMENT_SAMPLES = {
  gridIgnition: '/audio/sfx/grid_ignition.mp3',
  lap: '/audio/sfx/lap_chime.mp3',
  incoming_alert: '/audio/sfx/incoming_alert.mp3',
  uiOpen: '/audio/sfx/ui_open.mp3',
  uiClose: '/audio/sfx/ui_close.mp3',
  win: '/audio/sfx/win_fanfare.mp3',
  lose: '/audio/sfx/lose_sting.mp3',
  countdown: '/audio/sfx/countdown.mp3',
  countdownGo: '/audio/sfx/countdown_go.mp3',
};

export const AMBIENCE_SAMPLES = {
  amb_engine_loop: '/audio/sfx/engine_loop.wav',
  amb_water_loop: '/audio/sfx/water_loop.wav',
};
