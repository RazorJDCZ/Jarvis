# Auditoria UX/UI de Appa

## Fortalezas

- Estetica consistente, oscura y local-first.
- Navegacion clara por modulos.
- Dashboard con bento grid y personalizacion inicial.
- Componentes UI reutilizables: botones, cards, tabs, drawer, modal, toast.

## Problemas

- Textos con mojibake en varios lugares (`TecnologÃ­a`, `bÃºsqueda`, etc.).
- Acciones importantes no tienen Command Palette.
- Dashboard muestra controles de personalizacion correctamente solo en modo personalizar, pero todavia depende de carga manual.
- Ajustes estan demasiado concentrados.
- Privacidad no comunica todos los servicios pausados.
- Algunas acciones usan `window.open` en vez del plugin oficial de Tauri.
- Errores se muestran de forma desigual entre modulos.
- Falta busqueda universal e Inbox.

## Direccion objetivo

- Shell inmediato y estable.
- Atajos visibles y accesibles por teclado.
- Command Palette con `Ctrl+K`.
- Quick Capture con `Ctrl+Shift+Space`.
- Ajustes segmentados por dominio.
- Estados vacios honestos.
- Nada de pantallas falsas ni datos inventados.
