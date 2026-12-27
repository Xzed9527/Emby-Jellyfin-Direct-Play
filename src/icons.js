const play='<path fill="currentColor" stroke="none" d="M5.4 4.16a1.85 1.85 0 0 1 2.8-1.59l13.05 7.83a1.86 1.86 0 0 1 0 3.2L8.2 21.43a1.85 1.85 0 0 1-2.8-1.59Z"/>';
const skip='<path d="M4 3.2V9h5.8M4.4 8.6a8.63 8.63 0 1 1-.66 6.62"/>';
const icons={
    pip:'<rect x="2" y="4" width="20" height="16" rx="2.4"/><rect x="11.5" y="11" width="7.5" height="6" rx="1" fill="currentColor" stroke="none"/><path d="M5 7l3.7 3.7M5.5 11h3.4V7.6"/>',
    chapters:'<rect x="2.5" y="4" width="19" height="16" rx="2.3"/><path d="M9 4v16m4-11h5m-5 3h5m-5 3h3"/>',
    screen:'<rect x="2" y="4" width="20" height="14" rx="2.5"/><path d="M8 21h8"/>',
    play, pause:'<g fill="currentColor" stroke="none"><rect x="5" y="3.5" rx="1.1" width="5.1" height="17"/><rect x="13.9" y="3.5" rx="1.1" width="5.1" height="17"/></g>',
    exit:'<path d="M20 12H4M11.7 4.3 4 12l7.7 7.7"/>',
    next:'<path fill="currentColor" stroke="none" d="M4 5.4Q4 3 6 4.2l10.5 6.6q2 1.2 0 2.4L6 19.8Q4 21 4 18.6Z"/><path d="M19.5 5v14" stroke-width="2.4"/>',
    back:skip, forward:'<g transform="translate(24,0) scale(-1 1)">'+skip+'</g>',
    volume:'<path d="M3 9h3.7L12 4.6v14.8L6.7 15H3Z"/><path d="M15.7 8.5a5.1 5.1 0 0 1 0 7M18.8 5.4a9.3 9.3 0 0 1 0 13.2"/>',
    low:'<path d="M3 9h3.7L12 4.6v14.8L6.7 15H3Z"/><path d="M15.7 8.5a5.1 5.1 0 0 1 0 7"/>',
    mute:'<path d="M3 9h3.7L12 4.6v14.8L6.7 15H3ZM16 9.5l5 5m0-5-5 5"/>',
    captions:'<rect x="2" y="4.5" width="20" height="15" rx="3"/><path d="M5.4 11h3.2m3.2 0h6.8M5.4 15h7.2m3.2 0h2.8"/>',
    check:'<path d="m4.5 12.5 5.1 5.1L20 6.7" stroke-width="2.3"/>',
    settings:'<path d="m9.55 3 .55-1.1h3.8L15 4.4l1.9 1.1 2.8-.25 1.85 3.22-1.6 2.3v2.46l1.6 2.3-1.85 3.22-2.8-.25-1.9 1.1-1.1 2.5h-3.8L9 19.6l-1.9-1.1-2.8.25-1.85-3.22 1.6-2.3v-2.46l-1.6-2.3L4.3 5.25l2.8.25L9 4.4Z"/><circle cx="12" cy="12" r="3.5"/>',
    full:'<path d="M3 9V5q0-1.5 1.5-1.5H9m6 0h4.5Q21 3.5 21 5v4m0 6v4q0 1.5-1.5 1.5H15m-6 0H4.5Q3 20.5 3 19v-4"/>',
    restore:'<path d="M3 9h6V3m6 0v6h6m0 6h-6v6m-6 0v-6H3"/>',
    list:'<rect x="2.5" y="7.6" width="15.6" height="13" rx="2.2"/><path d="M6.3 3.5h13.1a2.3 2.3 0 0 1 2.3 2.3v10.4"/><path fill="currentColor" stroke="none" d="M8 10.8v6.6l5.5-3.3Z"/>',
    close:'<path d="M6 6l12 12M18 6 6 18"/>',
    up:'<path d="M4 15V20H20V15M12 15V3M7 8l5-5 5 5"/>',
    replay:'<path d="M4 3v6h6m-6-1a8.65 8.65 0 1 1-.2 7"/>',
    more:'<path d="M9 5l7 7-7 7"/>',
    info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.3" stroke-width="2.25"/>',
    plus:'<path d="M12 5v14M5 12h14"/>',
    minus:'<path d="M5 12h14"/>',
    bars:'<path d="M4 10v6m5-11v14m6-11v9m5-7v5" stroke-width="2.5"/>',
    resume:'<path d="M4 6v12M20 6v12M8 4a1 1 0 0 1 1.5-.85l8 5a1 1 0 0 1 0 1.7l-8 5A1 1 0 0 1 8 14Z"/>'
};
export function icon(id){
    const badge=(id==='back'||id==='forward')?'<text x="12" y="12.4" dominant-baseline="central" text-anchor="middle" font-family="Arial" font-weight="bold" fill="currentColor" stroke="none"></text>':'';
    return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">'+icons[id]+badge+'</svg>';
}
