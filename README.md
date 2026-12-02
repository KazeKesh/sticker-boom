# StickerBoom 🎬✨

Generador de **stickers animados para WhatsApp** a partir de tus videos, pensado para el móvil.

👉 **Úsalo aquí:** https://kazekesh.github.io/sticker-boom/

## Qué hace
- Sube un video desde la galería o grábalo.
- **Encuadre**: arrastra y pellizca el recuadro (o modo *Completo* con fondo transparente). Formas: cuadrado, redondeado o círculo.
- **Tiempo**: elige inicio y duración en la línea de tiempo (máx. 10 s finales), y velocidad 0.5×–2×.
- **Texto** opcional con contorno estilo meme.
- Exporta:
  - `sticker.webp` animado 512×512, optimizado automáticamente a < 500 KB (requisitos de WhatsApp).
  - `sticker-sonido.mp4` 512×512 **con audio**, para enviarlo como video (WhatsApp no admite sonido dentro de los stickers).
- Botón **Compartir** (Web Share API) para mandarlo directo a WhatsApp.

Todo se procesa en el navegador con [ffmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm): ningún video se sube a un servidor.

## Desarrollo
Sitio estático, sin build. Sirve la carpeta con cualquier servidor (`npx serve .`) y abre `index.html`.
