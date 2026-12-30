// "Draw a logo for my shop" is a picture. "Draw a flowchart" and "fix the image upload" are not.
export const wantsPicture = (text: string): boolean =>
  text.length < 600 && /^(?:please |can you |could you )?(?:make|create|generate|draw|paint|design|illustrate)\b(?: me)?[^.\n]{0,60}\b(?:picture|image|photo|logo|illustration|poster|drawing|painting|wallpaper|sticker|cartoon|portrait)\b(?! (?:upload|viewer|component|gallery|field|tag|picker|tool|class|function|page|api|file|folder|script))/i.test(text.trim())
