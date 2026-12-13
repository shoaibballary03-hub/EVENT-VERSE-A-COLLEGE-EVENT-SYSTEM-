/* ==========================================================================
   seed.js — Event Verse ✦ Abstract Cover Artwork Templates
   (Zero demo events or registrations — covers used by Admin Event Creator)
   ========================================================================== */
(function (global) {
  'use strict';

  const CES = (global.CES = global.CES || {});

  function escapeXml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function makePosterSvg(title, tag, c1, c2, accentHex, pattern) {
    const safeTitle = escapeXml(title);
    const safeTag = escapeXml(tag.toUpperCase());
    const motif =
      pattern === 'grid'
        ? '<path d="M0 90H800M0 180H800M0 270H800M0 360H800M160 0V450M320 0V450M480 0V450M640 0V450" stroke="#F4EEFF" stroke-opacity="0.07" stroke-width="1.5"/>'
        : pattern === 'waves'
        ? '<path d="M0 310C180 240 340 390 540 320C670 275 740 310 800 290V450H0Z" fill="#FF2E93" fill-opacity="0.14"/><path d="M0 360C220 300 420 420 800 340V450H0Z" fill="#A855F7" fill-opacity="0.16"/>'
        : '<circle cx="650" cy="120" r="150" fill="#FF2E93" fill-opacity="0.13"/><circle cx="140" cy="360" r="120" fill="#B8FF3C" fill-opacity="0.08"/>';

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${c1}"/>
          <stop offset="100%" stop-color="${c2}"/>
        </linearGradient>
      </defs>
      <rect width="800" height="450" fill="url(#g)"/>
      ${motif}
      <path d="M685 62C688.5 85.5 699.5 96.5 723 100C699.5 103.5 688.5 114.5 685 138C681.5 114.5 670.5 103.5 647 100C670.5 96.5 681.5 85.5 685 62Z" fill="${accentHex}" fill-opacity="0.9"/>
      <rect x="52" y="54" width="168" height="32" rx="16" fill="#08060C" fill-opacity="0.55" stroke="${accentHex}" stroke-opacity="0.55"/>
      <text x="136" y="75" font-family="Plus Jakarta Sans, Segoe UI, sans-serif" font-size="13" font-weight="700" fill="#F4EEFF" text-anchor="middle" letter-spacing="1.5">${safeTag}</text>
      <text x="52" y="232" font-family="Syne, Segoe UI, sans-serif" font-size="44" font-weight="800" fill="#F4EEFF">${safeTitle}</text>
      <text x="52" y="278" font-family="Plus Jakarta Sans, Segoe UI, sans-serif" font-size="19" fill="#B9AEC9">Event Verse ✦</text>
      <rect x="52" y="318" width="96" height="5" rx="2.5" fill="${accentHex}"/>
    </svg>`;

    return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
  }

  const PRESET_POSTERS = [
    {
      id: 'cover-magenta',
      label: 'Neon Magenta',
      url: makePosterSvg('Event Verse ✦', 'Technical', '#0E0A14', '#3B0F36', '#FF2E93', 'grid')
    },
    {
      id: 'cover-coral',
      label: 'Cultural Amber',
      url: makePosterSvg('Event Verse ✦', 'Cultural', '#171021', '#4A1822', '#FF6B4A', 'waves')
    },
    {
      id: 'cover-lime',
      label: 'Acid Lime',
      url: makePosterSvg('Event Verse ✦', 'Sports', '#08060C', '#1D2912', '#B8FF3C', 'circles')
    },
    {
      id: 'cover-violet',
      label: 'Ultra Violet',
      url: makePosterSvg('Event Verse ✦', 'Workshop', '#0E0A14', '#2D1654', '#A855F7', 'grid')
    }
  ];

  CES.seed = {
    PRESET_POSTERS,
    makePosterSvg
  };
})(window);
