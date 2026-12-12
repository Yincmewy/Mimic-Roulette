import { useId } from 'react'

// 以 16 × 16 像素格绘制，和酒馆立绘共用同一组硬边轮廓。
const shapes = {
  glass: 'M1 2h10v1H1zM1 4h2v2H1zM3 6h2v2H3zM5 8h2v2H5zM7 9h2v5H7zM9 7h2v2H9zM11 5h2v2h-2zM13 3h2v2h-2zM4 14h8v1H4zM4 4h7v1H4zM6 5h4v2H6zM12 1h3v2h-3z',
  enter: 'M6 1h8v14H6v-2h6V3H6zM1 7h6V4h1v1h1v1h1v1h1v2h-1v1H9v1H8v1H7V9H1z',
  book: 'M1 3h2v9h4v1H3v-1H1zM3 2h4v1H3zM7 3h2v11H7zM9 2h4v1H9zM13 3h2v9h-2zM9 12h4v1H9zM4 5h2v1H4zM4 8h2v1H4zM10 5h2v1h-2zM10 8h2v1h-2z',
  sound: 'M1 6h3V5h1V4h1V3h2v10H6v-1H5v-1H4v-1H1zM10 6h1v4h-1zM12 3h1v1h1v2h1v4h-1v2h-1v1h-1v-2h1V5h-1z',
  mute: 'M1 6h3V5h1V4h1V3h2v10H6v-1H5v-1H4v-1H1zM10 5h1v1h1v1h1V6h1V5h1v2h-1v2h1v2h-1v-1h-1V9h-1v1h-1v1h-1V9h1V7h-1z',
  expand: 'M1 1h5v2H3v3H1zM10 1h5v5h-2V3h-3zM1 10h2v3h3v2H1zM13 10h2v5h-5v-2h3z',
  shrink: 'M4 1h2v5H1V4h3zM10 1h2v3h3v2h-5zM1 10h5v5H4v-3H1zM10 10h5v2h-3v3h-2z',
  close: 'M2 2h2v1h1v1h1v1h1v1h2V5h1V4h1V3h1V2h2v2h-1v1h-1v1h-1v1h-1v2h1v1h1v1h1v1h1v2h-2v-1h-1v-1h-1v-1H9v-1H7v1H6v1H5v1H4v1H2v-2h1v-1h1v-1h1V9h1V7H5V6H4V5H3V4H2z',
  next: 'M5 2h2v1h1v1h1v1h1v1h1v1h1v2h-1v1h-1v1H9v1H8v1H7v1H5v-2h1v-1h1v-1h1V9h1V7H8V6H7V5H6V4H5z',
  bag: 'M5 1h6v2H5zM4 3h2v2H4zM10 3h2v2h-2zM2 5h12v4H9V8H7v1H2zM2 10h5v1h2v-1h5v4H2z',
  chat: 'M1 2h14v10H8v1H6v1H4v-2H1zM3 4v6h10V4zM5 6h6v2H5z',
  eye: 'M1 7h1V6h1V5h2V4h6v1h2v1h1v1h1v2h-1v1h-1v1h-2v1H5v-1H3v-1H2V9H1zM3 7v2h2v1h6V9h2V7h-2V6H5v1zM6 7h1V6h2v1h1v2H9v1H7V9H6z',
  star: 'M7 1h2v4h1v1h1v1h4v2h-4v1h-1v1H9v4H7v-4H6v-1H5V9H1V7h4V6h1V5h1z',
}

export function Pixel({ name, size = 20 }: { name: keyof typeof shapes; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 16 16" shapeRendering="crispEdges" fill="currentColor" aria-hidden="true">
    <path d={shapes[name]} fillRule="evenodd" />
  </svg>
}

// 手绘字标，每个汉字占 20 格。共用轮廓叠出亮面、暗面和立体字底。
const titleGlyphs = [
  'M3 0h3v4h2v3H6v2h2v3H6v7H1v-3h2v-3H0v-3h3V7H0V4h3z M9 2h3v11h1v-1h2v3h-2v1h-2v1H8v-3h1z M13 1h2v2h1v4h-2V5h-1z M17 1h3v9h-1v3h1v2h1v4h-2v-1h-1v-2h-2v2h-2v1h-3v-2h2v-1h2v-2h1v-3h1z',
  'M9 0h3v3h8v3h-6v1h2v1h2v1h2v3h-4v-1h-2v-1h-2V8h-2V7H9v2H7v1H5v1H3v1H0V9h2V8h2V7h2V6H0V3h9z M8 10h3v1h1v2H9v-1H8z M1 13h3v4H3v2H0v-3h1z M5 13h3v3h5v-2h3v4h-1v1H6v-1H5z M10 14h2v1h-2z M16 12h3v2h1v4h-3v-3h-1z',
  'M0 0h3v1h2v3H2V3H0z M0 6h3v1h2v3H2V9H0z M3 12h2v4H4v2H3v1H0v-3h1v-2h2z M6 0h14v3h-4v2h4v14H6V5h4V3H6z M12 3v2h2V3z M9 7v4h1V7z M12 7v3h-1v2H9v1h8v-2h-3V7z M16 7v2h1V7z M9 15v1h8v-1z',
  'M2 0h3v2h3v5H6V5H4v1H3v2H0V4h1V2h1z M3 8h3v6h1v-1h1v4H6v1H4v1H2V9h1z M12 0h4v2h4v5h-2v5h-6v1h8v6H9V7H8V2h4z M11 5v1h6V5z M12 8v2h4V8z M12 15v2h5v-2z',
]

export function TavernLogo() {
  const id = useId()
  return (
    <h1 className="tavern-logo">
      <span className="sr-only">拟态酒馆</span>
      <svg viewBox="0 0 112 39" shapeRendering="crispEdges" aria-hidden="true">
        <defs>
          <g id={id} fillRule="evenodd">
            {titleGlyphs.map((d, i) => <path key={i} d={d} transform={`translate(${12 + i * 23} ${i === 0 || i === 3 ? 13 : 11})`} />)}
          </g>
          <linearGradient id={id + 'ink'} x2="0" y2="1">
            <stop stopColor="#fffcdf" offset=".54" />
            <stop stopColor="#ffdfac" offset=".54" />
            <stop stopColor="#ffdfac" offset=".85" />
            <stop stopColor="#ffad89" offset=".85" />
          </linearGradient>
          <g id={id + 'horn'}>
            <path d="M9 17H7v-2H5v-3H4V5h1V3h1V1h2v5h1v2h2v2h4v3h3v5z" fill="#240e22"/>
            <path d="M10 16H8v-2H6v-3H5V6h1V4h1v3h1v2h2v2h4v2h2v3z" fill="#bc2554"/>
            <path d="M6 6h1v4h2v2h3v1H8v-1H6z" fill="#ff7490"/>
            <path d="M3 18h1v2h2v1H4v2H3v-2H1v-1h2zM7 27h2v2H7zM19 5h1v2h2v1h-2v2h-1V8h-2V7h2z" fill="#ffcf85" />
          </g>
        </defs>
        <use href={'#' + id + 'horn'} />
        <use href={'#' + id + 'horn'} transform="translate(112 0) scale(-1 1)" />
        <path fill="#391027" d="M49 2h5v1h4V2h5v5h-2v2h-2v1h-6V9h-2V7h-2z"/>
        <path fill="#ff5679" d="M50 3h4v1h1v1h2V4h1V3h4v3h-2v2h-2v1h-4V8h-2V6h-2z"/>
        <path fill="#ffe8c1" d="M51 3h2v1h-2zM50 4h1v1h-1z"/>
        <use href={'#' + id} y="2" fill="#240a20" stroke="#240a20" strokeWidth="5" />
        <use href={'#' + id} y="2" fill="#b43156" stroke="#b43156" strokeWidth="2" />
        <use href={'#' + id} fill="#601333" stroke="#601333" strokeWidth="2" />
        <use href={'#' + id} fill={`url(#${id}ink)`} />
      </svg>
      <span className="subtitle">恶魔特饮</span>
    </h1>
  )
}
