// Run: node --test tests/watch-time.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
function setup() {
  const elements = new Map();
  const get = id => {
    if (!elements.has(id)) elements.set(id, {value: '', textContent: '', style: {}, classList:{add(){}}, addEventListener() {}});
    return elements.get(id);
  };
  const ctx = vm.createContext({ URLSearchParams, console, setTimeout, clearTimeout,
    localStorage: {getItem: () => null}, window: {},
    document: {addEventListener() {}, getElementById: get, querySelector: () => null},
  });
  for (const file of ['app.js', 'videos.js', 'youtube-api.js', 'analytics-api.js', 'preview.js', 'markdown.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), ctx);
  }
  const run = code => vm.runInContext(code, ctx);
  run("renderAllVideos = () => {}; renderTrafficSources = () => {}; showToast = () => {}; strategies = [];");
  get('input-date-start').value = '2026-10-01';
  get('input-date-end').value = '2026-10-31';
  get('input-year').value = '2026';
  get('input-month').value = '10';
  return {ctx, get, run};
}
const video = {id:'video1', title:'test', type:'long', date:'2026-10-28', duration:'6:37', durationSeconds:397, views:1215, analytics:{estimatedMinutesWatched:258}};
test('uses measured minutes, ignores views/duration, distinguishes zero/missing/partial', () => {
  const {ctx,run} = setup(); ctx.sample = video;
  assert.equal(run('calcTypeStats([sample]).watchHours'), 4.3);
  assert.equal(run('formatWatchSummary(summarizeWatchTime([sample]))'), '4.3시간');
  assert.equal(run('calcTypeStats([{...sample, views:999999, durationSeconds:999999}]).watchHours'), 4.3);
  assert.equal(run('summarizeWatchTime([{analytics:{estimatedMinutesWatched:0}}]).hours'), 0);
  assert.equal(run('summarizeWatchTime([{}]).hours'), null);
  assert.equal(run('summarizeWatchTime([{analytics:{estimatedMinutesWatched:null}}]).hours'), null);
  assert.equal(run('formatWatchSummary(summarizeWatchTime([sample,{}]))'), '4.3시간 (부분 집계 · 1/2개 영상)');
});
test('channel query has period but no video filter; rejects wrong channel', async () => {
  const {ctx,run} = setup();
  run("reportChannelId = 'channel1';");
  const urls=[];
  ctx.fetch=async url => {urls.push(url); return {ok:true,json:async()=>url.includes('/channels?')?{items:[{id:'channel1'}]}:{rows:[[600]]}}};
  assert.equal((await run("fetchChannelWatchTime('2026-10-01','2026-10-31')")).hours,10);
  const url=new URL(urls[1]);
  assert.equal(url.searchParams.get('startDate'),'2026-10-01');
  assert.equal(url.searchParams.has('filters'),false);
  run("reportChannelId = 'other';");
  await assert.rejects(run("fetchChannelWatchTime('2026-10-01','2026-10-31')"),/채널이 다릅니다/);
});
test('missing channel value is null in saved data and report, never synthetic zero', () => {
  const {ctx,run}=setup();
  ctx.sample=video;
  run('currentVideos = [sample]; channelWatch = {hours:4.3};');
  assert.equal(run('collectReportData().watchHours'),4.3);
  assert.match(run('generateMarkdown(collectReportData())'),/4.3시간/);
  run('invalidateAnalytics();');
  assert.equal(run('collectReportData().watchHours'),null);
  assert.equal(run('currentVideos[0].analytics'),undefined);
  assert.match(run('generateMarkdown(collectReportData())'),/채널 전체 시청시간 \| 분석 연동 필요/);
});
test('fetch lifecycle: success, failure clears stale values, old request cannot overwrite new period',async()=>{
  const {ctx,run,get}=setup();ctx.sample=video;
  run("currentVideos=[sample]; reportChannelId='channel1'; oauthAccessToken='test'; fetchRetentionData=async()=>null; fetchTrafficSources=async()=>[]; fetchVideoAnalytics=async()=>({video1:{estimatedMinutesWatched:258,views:1215}}); fetchChannelWatchTime=async()=>({hours:10});");
  await run('fetchAllAnalytics()');
  assert.equal(run('channelWatch.hours'),10);
  assert.equal(run('calcTypeStats(currentVideos).watchHours'),4.3);
  run("fetchChannelWatchTime=async()=>{throw new Error('failed')}");
  await run('fetchAllAnalytics()');
  assert.equal(run('channelWatch'),null);
  assert.equal(get('stat-watch').value,'');
  assert.equal(run('watchStatus'),'조회 실패');
  let resolve;
  ctx.pending=new Promise(r=>{resolve=r});
  run('fetchChannelWatchTime=()=>pending;');
  const request=run('fetchAllAnalytics()');
  run('invalidateAnalytics(); channelWatch={hours:20};');
  resolve({hours:99});await request;
  assert.equal(run('channelWatch.hours'),20);
});
