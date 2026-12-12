# Reframe interface design

A person who learns an action in the player should recognize it in the Chrome toolbar menu. Use the same icon, name and relative position wherever the action appears. The surrounding controls can differ when the host already provides them.

## Changing a menu action

Both menus render the same action list in [menu.js](src/popup/menu.js). Change the list once, in reading order, so keyboard navigation follows the visible order. Keep the appearance of those actions in the shared `.menu-list` rules in [popup.css](src/popup/popup.css). Use the embedded layout rules for differences in available space.

The table follows the current reading order. The keys identify drawings in the catalog. Some drawings serve more than one purpose, so check the other uses before replacing one.

| Action in Brazilian Portuguese | Icon key | Context |
| --- | --- | --- |
| Voltar ao recorte | `enlarge` | While watching the full video with a crop to return to |
| Perfis | `profiles` | Alongside the active profile, with the stronger lilac background |
| Alterar área | `thumbnailSize` | Opens the editor for the current crop |
| Exibição | `fullVideo` | Opens the display settings |
| Fechar ampliação | `close` | Below a divider, with a transparent icon background |

The toolbar menu also has a playback and volume bar above the list. In the player, the native controls serve that purpose.

## Reusing an icon

Look up the action in its existing UI first, then find its drawing in `ICON_DEFINITIONS` in [ui.js](src/ui.js). Use the same key even when the size or surrounding button differs. For example, deleting a profile and deleting all local data both use `trash`. To change that drawing everywhere, edit its definition once.

Use `createButton` for a new button and `setButtonContent` when its state changes. Use `StreamCropUI.createIcon` when adding a drawing to an existing control. Keep the translated name on the control, including when only the icon is visible. Decorative SVGs stay hidden from screen readers. Add English message keys and Brazilian Portuguese translations in [core.js](src/core.js).

When no existing drawing conveys the action, add one definition in the shared catalog. Follow its 20 by 20 coordinate system, rounded strokes and `currentColor`. Set size, color and background in CSS. The brand mark, illustrations of browser controls and progress indicators serve different purposes from action icons.

## Evolving the design

Use [brand.css](src/brand.css) for shared colors, typography, spacing and focus styles. A palette change belongs there. A change to the way icons sit in a menu row belongs in the shared row styles. Keep keyboard focus visible and check forced colors.

When changing a convention, update this guide and the shared implementation together. In the [browser tests](tests/README.md), compare both menus in the same state. Check the visible order, accessible names and active icons, allowing the palette to evolve. Check the toolbar with sound on and muted, and both menus with and without the return action. For a new use of an existing icon, verify that the control renders the shared drawing.
