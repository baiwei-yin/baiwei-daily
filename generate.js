#!/usr/bin/env node
/**
 * 白薇生鲜日报看板生成脚本
 * 每天 10:30 运行，从 Redoc 拉取最新日报内容，生成 index.html
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

// Redoc 文档 ID
const DOC_ID = '4d51940e6078f87b576404ec7870d5c0';

async function fetchDoc() {
  const result = execSync(
    `bunx @xhs/hi-workspace-cli@0.2.9 redoc:read --doc-id ${DOC_ID} 2>/dev/null || true`,
    { encoding: 'utf-8', cwd: process.env.HOME }
  );
  return result;
}

function parseLatestReport(content) {
  // 取最新一篇（第一个日报块）
  const lines = content.split('\n');
  
  // 提取日期
  const dateMatch = content.match(/日期：(\d{4}-\d{2}-\d{2})/);
  const date = dateMatch ? dateMatch[1] : new Date().toISOString().slice(0, 10);
  
  // 提取 GMV 核心数据
  const gmvMatch = content.match(/当日GMV[（(]万元[)）][^\|]*\|[^\|]*\|[^\|]*([0-9.]+)[^\|]*\|[^\|]*([0-9.]+)%/);
  
  // 提取所有表格行 - TOP商家
  const topMerchants = [];
  const merchantRegex = /\|\s*(\d+)\s*\|\s*([^|]+?)\s*\|\s*([0-9.]+)\s*\|\s*([^|]+?)\s*\|/g;
  let match;
  let inTopTable = false;
  
  const topTableStart = content.indexOf('当日GMV＞1万商家表现');
  const topTableEnd = content.indexOf('⚠️', topTableStart);
  const topSection = topTableStart > -1 ? content.slice(topTableStart, topTableEnd > -1 ? topTableEnd : topTableStart + 3000) : '';
  
  while ((match = merchantRegex.exec(topSection)) !== null) {
    const rank = parseInt(match[1]);
    if (rank >= 1 && rank <= 10) {
      topMerchants.push({
        rank,
        name: match[2].trim(),
        gmv: parseFloat(match[3]),
        change: match[4].trim()
      });
    }
  }

  // 提取掉量预警
  const warnings = [];
  const warnStart = content.indexOf('掉量预警商家');
  const warnEnd = content.indexOf('暴涨需关注', warnStart);
  const warnSection = warnStart > -1 ? content.slice(warnStart, warnEnd > -1 ? warnEnd : warnStart + 2000) : '';
  const warnRegex = /\|\s*([^|]+?)\s*\|\s*([0-9.]+)\s*\|\s*([0-9.]+)\s*\|\s*(-[0-9.]+%)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|/g;
  while ((match = warnRegex.exec(warnSection)) !== null) {
    if (match[1].includes('商家名称') || match[1].includes('---')) continue;
    warnings.push({
      name: match[1].trim(),
      today: match[2],
      yesterday: match[3],
      drop: match[4],
      field: match[5].trim(),
      reason: match[6].trim().slice(0, 60)
    });
  }

  // 提取暴涨商家
  const surges = [];
  const surgeStart = content.indexOf('暴涨需关注商家');
  const surgeEnd = content.indexOf('四、流量', surgeStart);
  const surgeSection = surgeStart > -1 ? content.slice(surgeStart, surgeEnd > -1 ? surgeEnd : surgeStart + 2000) : '';
  const surgeRegex = /\|\s*([^|]+?)\s*\|\s*([0-9.]+)\s*\|\s*([0-9.]+)\s*\|\s*(\+[0-9.]+%)\s*\|/g;
  while ((match = surgeRegex.exec(surgeSection)) !== null) {
    if (match[1].includes('商家名称') || match[1].includes('---')) continue;
    surges.push({
      name: match[1].trim(),
      today: match[2],
      yesterday: match[3],
      rise: match[4]
    });
  }

  // 提取流量数据
  const flowData = {
    noteGMV: '',
    liveGMV: '',
    kGMV: '',
    noteCount: '',
    liveCount: ''
  };
  
  const noteGMVMatch = content.match(/商笔GMV\s*\|\s*([0-9.]+万)/);
  if (noteGMVMatch) flowData.noteGMV = noteGMVMatch[1];
  
  const liveGMVMatch = content.match(/店播GMV\s*\|\s*([0-9.]+万)/);
  if (liveGMVMatch) flowData.liveGMV = liveGMVMatch[1];
  
  const kGMVMatch = content.match(/K播GMV\s*\|\s*([0-9.]+万)/);
  if (kGMVMatch) flowData.kGMV = kGMVMatch[1];

  // 从核心概览直接抓
  const overviewMatch = content.match(/当日GMV[（(]万元[)）][\s\S]*?实际[\s\S]*?\|\s*([0-9.]+)\s*\|[\s\S]*?\|\s*([+-]?[0-9.]+%)/);

  return {
    date,
    topMerchants,
    warnings,
    surges,
    flowData,
    rawContent: content
  };
}

function extractGMVStats(content) {
  // 直接从日报文本中提取核心指标
  const stats = {
    gmv: '--',
    target: '--',
    rate: '--',
    change: '--',
    orders: '--',
    merchants: '--',
    noteGMV: '--',
    noteGMVChange: '',
    liveGMV: '--',
    liveGMVChange: '',
    kGMV: '--',
    kGMVChange: ''
  };

  // 当日 GMV
  const gmvLine = content.match(/当日GMV[（(]万元[)）][^|]*\|[^|]*\|[^|]*([0-9.]+)[^|]*\|[^|]*([0-9.]+)%[^|]*\|[^|]*([^|]+)\|[^|]*([+-][0-9.]+%)/);
  if (gmvLine) {
    stats.gmv = gmvLine[1];
    stats.rate = gmvLine[2] + '%';
    stats.change = gmvLine[4];
  }

  // 订单量
  const ordersMatch = content.match(/订单量[（(]单[)）][^|]*\|[^|]*\|[^|]*([0-9,]+)/);
  if (ordersMatch) stats.orders = ordersMatch[1];

  // 动销商家
  const merchantsMatch = content.match(/动销商家[（(]家[)）][^|]*\|[^|]*\|[^|]*([0-9]+)/);
  if (merchantsMatch) stats.merchants = merchantsMatch[1];

  // 商笔GMV
  const noteMatch = content.match(/商笔GMV\s*\|\s*([0-9.]+万)[^|]*\|[^|]*\|[^|]*([^|]+)\|[^|]*([+-][0-9.]+%)/);
  if (noteMatch) {
    stats.noteGMV = noteMatch[1];
    stats.noteGMVChange = noteMatch[3];
  }

  // 店播GMV  
  const liveMatch = content.match(/店播GMV\s*\|\s*([0-9.]+万)[^|]*\|[^|]*\|[^|]*([^|]+)\|[^|]*([+-][0-9.]+%)/);
  if (liveMatch) {
    stats.liveGMV = liveMatch[1];
    stats.liveGMVChange = liveMatch[3];
  }

  // K播GMV
  const kMatch = content.match(/K播GMV\s*\|\s*([0-9.]+万)[^|]*\|[^|]*\|[^|]*([^|]+)\|[^|]*([+-][0-9.]+%)/);
  if (kMatch) {
    stats.kGMV = kMatch[1];
    stats.kGMVChange = kMatch[3];
  }

  return stats;
}

function generateHTML(data, rawContent) {
  const stats = extractGMVStats(rawContent);
  const { date, topMerchants, warnings, surges } = data;
  
  const dateObj = new Date(date);
  const weekDays = ['日', '一', '二', '三', '四', '五', '六'];
  const dateStr = `${date.slice(5,7).replace(/^0/, '')}月${date.slice(8,10).replace(/^0/, '')}日（周${weekDays[dateObj.getDay()]}）`;

  const topMerchantsHTML = topMerchants.length > 0 ? topMerchants.map(m => {
    const isUp = m.change.includes('+');
    const isDown = m.change.includes('-');
    return `
      <div class="merchant-row">
        <span class="rank">${m.rank}</span>
        <span class="merchant-name">${m.name.replace('的店', '')}</span>
        <span class="gmv">${m.gmv}万</span>
        <span class="change ${isUp ? 'up' : isDown ? 'down' : ''}">${m.change}</span>
      </div>`;
  }).join('') : '<div class="empty-tip">暂无数据</div>';

  const warningsHTML = warnings.length > 0 ? warnings.map(w => `
    <div class="alert-item">
      <div class="alert-name">⚠️ ${w.name.replace('的店', '')}</div>
      <div class="alert-meta">${w.today}万 ← ${w.yesterday}万 <span class="down">${w.drop}</span> · ${w.field}</div>
      <div class="alert-reason">${w.reason}</div>
    </div>`).join('') : '<div class="empty-tip">今日无掉量预警</div>';

  const surgesHTML = surges.length > 0 ? surges.slice(0, 5).map(s => `
    <div class="surge-item">
      <div class="surge-name">🚀 ${s.name.replace('的店', '')}</div>
      <div class="surge-meta">${s.today}万 ← ${s.yesterday}万 <span class="up">${s.rise}</span></div>
    </div>`).join('') : '<div class="empty-tip">今日无暴涨商家</div>';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>白薇生鲜日报 · ${dateStr}</title>
  <style>
    :root {
      --green: #4a7c59;
      --light-green: #f0f7f2;
      --soft-green: #c8e6d2;
      --orange: #d4724a;
      --red: #c0392b;
      --blue: #2980b9;
      --text: #2a2a2a;
      --text-soft: #888;
      --text-mid: #555;
      --bg: #fafaf8;
      --border: #e4ede7;
      --tag-bg: #e8f3ec;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, "PingFang SC", "Helvetica Neue", sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.8;
      padding: 0 20px 80px;
    }
    .container { max-width: 680px; margin: 0 auto; }

    /* Header */
    .header { padding: 48px 0 32px; }
    .header-tag {
      font-size: 0.72rem;
      font-weight: 700;
      color: var(--green);
      letter-spacing: 0.1em;
      margin-bottom: 8px;
      opacity: 0.8;
    }
    .header h1 { font-size: 1.6rem; font-weight: 800; letter-spacing: -0.02em; margin-bottom: 4px; }
    .header-sub { font-size: 0.85rem; color: var(--text-soft); margin-bottom: 24px; }
    .update-time { font-size: 0.75rem; color: #bbb; }

    /* GMV 核心数据 */
    .gmv-block {
      background: var(--light-green);
      border-radius: 12px;
      padding: 20px 20px 16px;
      margin-bottom: 8px;
    }
    .gmv-main {
      display: flex;
      align-items: baseline;
      gap: 10px;
      margin-bottom: 4px;
    }
    .gmv-number { font-size: 2rem; font-weight: 800; color: var(--green); }
    .gmv-unit { font-size: 0.85rem; color: var(--text-soft); }
    .gmv-change { font-size: 0.9rem; font-weight: 600; }
    .gmv-meta { font-size: 0.8rem; color: var(--text-soft); margin-bottom: 16px; }
    .gmv-fields {
      display: grid;
      grid-template-columns: 1fr 1fr 1fr;
      gap: 12px;
    }
    .field-item { }
    .field-label { font-size: 0.72rem; color: var(--text-soft); margin-bottom: 2px; }
    .field-value { font-size: 0.92rem; font-weight: 600; color: var(--text); }
    .field-change { font-size: 0.72rem; }

    /* Section */
    .section { padding: 32px 0; border-top: 1px solid var(--border); }
    .section-header { margin-bottom: 16px; }
    .section-icon { font-size: 1rem; margin-bottom: 2px; }
    .section-title { font-size: 1rem; font-weight: 700; }

    /* TOP 商家 */
    .merchant-row {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 10px 0;
      border-bottom: 1px solid var(--border);
      font-size: 0.88rem;
    }
    .merchant-row:last-child { border-bottom: none; }
    .rank {
      width: 20px;
      font-size: 0.75rem;
      font-weight: 700;
      color: var(--text-soft);
      flex-shrink: 0;
    }
    .merchant-row:nth-child(1) .rank,
    .merchant-row:nth-child(2) .rank,
    .merchant-row:nth-child(3) .rank { color: var(--green); }
    .merchant-name { flex: 1; font-weight: 500; }
    .gmv { font-weight: 700; color: var(--text); }
    .change { font-size: 0.78rem; font-weight: 600; width: 60px; text-align: right; }

    /* 预警 & 暴涨 */
    .alert-item, .surge-item {
      padding: 14px 0;
      border-bottom: 1px solid var(--border);
    }
    .alert-item:last-child, .surge-item:last-child { border-bottom: none; }
    .alert-name, .surge-name {
      font-size: 0.9rem;
      font-weight: 600;
      margin-bottom: 4px;
    }
    .alert-meta, .surge-meta {
      font-size: 0.8rem;
      color: var(--text-soft);
      margin-bottom: 4px;
    }
    .alert-reason {
      font-size: 0.78rem;
      color: var(--text-mid);
    }

    /* 颜色 */
    .up { color: #c0392b; }
    .down { color: #2980b9; }

    .empty-tip {
      font-size: 0.85rem;
      color: var(--text-soft);
      padding: 16px 0;
    }

    /* Footer */
    .footer {
      padding-top: 40px;
      border-top: 1px solid var(--border);
      font-size: 0.75rem;
      color: #bbb;
      text-align: center;
    }
  </style>
</head>
<body>
  <div class="container">

    <div class="header">
      <div class="header-tag">白薇 · 生鲜类目 AM · 日报看板</div>
      <h1>${dateStr}</h1>
      <div class="header-sub">小红书交易部 · 生鲜类目 · 商家经营日报</div>
      <div class="update-time">每日 10:30 自动更新 · 由团子 🦊 生成</div>
    </div>

    <!-- GMV 核心 -->
    <div class="gmv-block">
      <div class="gmv-main">
        <span class="gmv-number">${stats.gmv}</span>
        <span class="gmv-unit">万元</span>
        <span class="gmv-change ${stats.change && stats.change.includes('+') ? 'up' : 'down'}">${stats.change}</span>
      </div>
      <div class="gmv-meta">当日 GMV · 达成率 ${stats.rate} · 订单 ${stats.orders} 单 · 动销 ${stats.merchants} 家</div>
      <div class="gmv-fields">
        <div class="field-item">
          <div class="field-label">📝 商笔 GMV</div>
          <div class="field-value">${stats.noteGMV}</div>
          <div class="field-change ${stats.noteGMVChange && stats.noteGMVChange.includes('+') ? 'up' : 'down'}">${stats.noteGMVChange}</div>
        </div>
        <div class="field-item">
          <div class="field-label">🎬 店播 GMV</div>
          <div class="field-value">${stats.liveGMV}</div>
          <div class="field-change ${stats.liveGMVChange && stats.liveGMVChange.includes('+') ? 'up' : 'down'}">${stats.liveGMVChange}</div>
        </div>
        <div class="field-item">
          <div class="field-label">⭐ K播 GMV</div>
          <div class="field-value">${stats.kGMV}</div>
          <div class="field-change ${stats.kGMVChange && stats.kGMVChange.includes('+') ? 'up' : 'down'}">${stats.kGMVChange}</div>
        </div>
      </div>
    </div>

    <!-- TOP 商家 -->
    <div class="section">
      <div class="section-header">
        <div class="section-icon">🏆</div>
        <div class="section-title">TOP 商家（当日 GMV 前10）</div>
      </div>
      ${topMerchantsHTML}
    </div>

    <!-- 掉量预警 -->
    <div class="section">
      <div class="section-header">
        <div class="section-icon">⚠️</div>
        <div class="section-title">掉量预警</div>
      </div>
      ${warningsHTML}
    </div>

    <!-- 暴涨关注 -->
    <div class="section">
      <div class="section-header">
        <div class="section-icon">🚀</div>
        <div class="section-title">暴涨需关注</div>
      </div>
      ${surgesHTML}
    </div>

    <div class="footer">由团子 🦊 每日 10:30 自动生成 · 数据来源：小红书商家经营日报</div>
  </div>
</body>
</html>`;
}

async function main() {
  console.log('📥 拉取 Redoc 日报...');
  const raw = await fetchDoc();
  
  console.log('🔧 解析数据...');
  const data = parseLatestReport(raw);
  
  console.log('📄 生成 HTML...');
  const html = generateHTML(data, raw);
  
  const outPath = path.join(__dirname, 'index.html');
  fs.writeFileSync(outPath, html, 'utf-8');
  console.log(`✅ 已写入 ${outPath}`);
}

main().catch(console.error);
