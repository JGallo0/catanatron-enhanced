/** Scenic silhouettes behind the transparent WebGL stage. */
export default function AvatarStageBackdrop({ theme }: { theme: string }) {
  return (
    <svg className="avatar-3d-canvas__backdrop" viewBox="0 0 640 400"
      preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {theme === "ocean" && <>
        <path fill="#39718b" d="M0 206 Q68 171 144 208 L201 214 Q253 183 297 214 L640 213 V400 H0Z" />
        <path fill="#0b3853" d="M0 230 Q147 211 323 230 T640 226 V400 H0Z" />
        <path fill="#16364a" d="M0 181 L68 195 105 232 85 254 0 265ZM640 165 L585 183 552 233 586 249 640 254Z" />
        <path fill="#dfcbb0" d="M576 190 L578 145 H587 L591 188Z" />
        <path fill="#253c4b" d="m575 147 7-10 8 10Z" />
        <path fill="none" stroke="#7eaec0" opacity=".32" strokeWidth="2" d="M39 285h133m291-23h105M15 332h190m265 18h124M95 244h137m224 58h152" />
      </>}
      {theme === "sunset" && <>
        <circle cx="475" cy="140" r="62" fill="#ffd18a" opacity=".87" />
        <path fill="#a76580" opacity=".55" d="M0 114q121-24 237 1t220 0q-84 23-215 16T0 130Z" />
        <path fill="#724964" d="M0 234 Q103 214 187 243 Q346 262 453 230 Q565 195 640 223 V400 H0Z" />
        <path fill="#382842" d="M0 264 Q102 232 200 285 Q390 310 550 252 L640 251 V400 H0Z" />
        <path stroke="#ffb688" opacity=".45" strokeWidth="3" d="M435 241h94m-113 14h130m-109 13h110m-88 19h71" />
        <path fill="none" stroke="#533b58" strokeWidth="3" d="M107 123q8-5 15 0q8-6 15-2m-63 19q7-5 13-1q7-6 13-3" />
      </>}
      {theme === "forest" && <>
        <path fill="#34594f" d="M0 270 Q160 167 320 237 Q480 167 640 258 V400 H0Z" />
        {[32, 95, 151, 494, 554, 615].map((x, i) => (
          <path key={x} fill={i % 2 ? "#173b34" : "#102c28"}
            d={`M${x} ${72 + (i % 3) * 27} l44 115h-19l33 70h-45v90h-24v-90h-44l32-70h-18Z`} />
        ))}
        <path fill="#9cc5aa" opacity=".22" d="M0 277 Q174 227 347 260 T640 267 Q508 300 324 285 T0 312Z" />
        <path fill="#0d2825" d="M0 338 Q128 296 252 327 T517 320 L640 337 V400 H0Z" />
      </>}
      {theme === "mountain" && <>
        <path fill="#788a9e" d="M0 254 L126 82 203 177 262 136 331 220 421 102 501 183 567 63 640 187 V400 H0Z" />
        <path fill="#c3cdd4" d="M83 142l43-60 50 62-27-9-19 14-12-19ZM385 149l36-47 48 49-27-9-13 16-14-23ZM539 112l28-49 43 73-30-17-13 10-9-23Z" />
        <path fill="#384b64" d="M0 237 L97 197 179 267 267 218 405 280 511 225 640 261 V400 H0Z" />
        <path fill="#1d2c43" d="M0 317 L132 268 241 320 404 305 539 269 640 307 V400 H0Z" />
      </>}
      {theme === "gold" && <>
        <path fill="#ab8240" d="M0 235 Q123 176 275 239 T640 225 V400 H0Z" />
        <path fill="#795a32" d="M0 280 Q150 208 329 281 T640 260 V400 H0Z" />
        <path fill="#493b2e" d="M519 233l27-27 26 27v39h-53Z" />
        <path fill="none" stroke="#493b2e" strokeWidth="7" d="m525 189 46 72m-63-18 81-41" />
        {Array.from({ length: 18 }, (_, i) => {
          const x = i < 9 ? 10 + i * 18 : 485 + (i - 9) * 18;
          const y = 292 + i % 4 * 12;
          return <path key={i} fill="none" stroke="#dab46c" strokeWidth="2.8"
            d={`M${x} 400q-5-53 9 ${y - 400}m-9 23-8-14m9 8 11-15m-9 4-5-13`} />;
        })}
      </>}
      {theme === "crimson" && <>
        <path fill="#553245" d="M0 251 V128h17v19h19v-19h20v19h19v-19h18v69h42v-15h20v15h19v-15h20v15h240v-15h20v15h19v-15h20v15h44v-80h18v20h20v-20h19v20h20v-20h26v283H0Z" />
        <path fill="#2a2030" d="M0 400V265h640v135h-240v-93a80 80 0 0 0-160 0v93Z" />
        <path fill="#793c51" d="M111 162h40v85l-20-13-20 13Zm374 0h40v85l-20-13-20 13Z" />
        <path fill="#df985e" d="M42 181h11v28H42zm548-15h11v28h-11z" />
      </>}
    </svg>
  );
}
