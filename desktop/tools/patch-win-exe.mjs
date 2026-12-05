import fs from "node:fs";
import * as ResEdit from "resedit";

export function patchWindowsExe({
  exePath,
  icoPath,
  productName = "Luoyue MCDevManager",
  fileDescription = "Luoyue MCDevManager — 网易我的世界开发者后台桌面端",
  companyName = "Luoyue",
  version = "1.0.3",
  originalFilename = "Luoyue MCDevManager.exe",
}) {
  const exeBuf = fs.readFileSync(exePath);
  const exe = ResEdit.NtExecutable.from(exeBuf, { ignoreCert: true });
  const res = ResEdit.NtExecutableResource.from(exe);

  // 1. Replace Icon Group with our multi-resolution app.ico
  const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(icoPath));
  const existingGroups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  const iconGroupId = existingGroups.length > 0 ? existingGroups[0].id : 1;
  const iconLang = existingGroups.length > 0 ? existingGroups[0].lang : 1033;

  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    iconGroupId,
    iconLang,
    iconFile.icons.map((icon) => icon.data),
  );

  // 2. Update Windows Version Info metadata
  const viList = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
  const vi = viList.length > 0 ? viList[0] : ResEdit.Resource.VersionInfo.createEmpty();
  const verParts = version.split(".").map((n) => Number(n) || 0);
  while (verParts.length < 4) verParts.push(0);

  vi.setFileVersion(verParts[0], verParts[1], verParts[2], verParts[3], 1033);
  vi.setProductVersion(verParts[0], verParts[1], verParts[2], verParts[3], 1033);
  vi.setStringValues(
    { lang: 1033, codepage: 1200 },
    {
      CompanyName: companyName,
      FileDescription: fileDescription,
      FileVersion: `${verParts[0]}.${verParts[1]}.${verParts[2]}`,
      InternalName: productName,
      LegalCopyright: `Copyright (C) 2026 ${companyName}`,
      OriginalFilename: originalFilename,
      ProductName: productName,
      ProductVersion: `${verParts[0]}.${verParts[1]}.${verParts[2]}`,
    },
  );
  vi.outputToResourceEntries(res.entries);

  res.outputResource(exe);
  const outBuf = Buffer.from(exe.generate());
  fs.writeFileSync(exePath, outBuf);
}

// Allow direct CLI invocation
if (process.argv[1] && process.argv[1].endsWith("patch-win-exe.mjs") && process.argv[2] && process.argv[3]) {
  patchWindowsExe({ exePath: process.argv[2], icoPath: process.argv[3] });
  console.log("Patched PE icon & VersionInfo:", process.argv[2]);
}
