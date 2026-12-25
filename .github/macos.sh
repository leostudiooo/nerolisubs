set -euo pipefail
version=${RELEASE_TAG#v}
test "$(node -p "require('./package.json').version")" = "$version"
sudo apt-get install -y genisoimage
curl -fsSL --retry 3 https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign/0.29.0/apple-codesign-0.29.0-x86_64-unknown-linux-musl.tar.gz -o signer.tar.gz
echo "dbe85cedd8ee4217b64e9a0e4c2aef92ab8bcaaa41f20bde99781ff02e600002  signer.tar.gz" | sha256sum -c -
tar xzf signer.tar.gz
signer=./apple-codesign-0.29.0-x86_64-unknown-linux-musl/rcodesign
app=image/NeroliSubs.app
mkdir -p "$app/Contents/Resources" artifacts
mv payload "$app/Contents/MacOS"
cp src-tauri/icons/{icon.icns,nsubs.icns,nsubs.ico} "$app/Contents/Resources/"
ln -s /Applications image/Applications
python3 - "$app/Contents/Info.plist" <<'PY'
import json,plistlib,sys
config=json.load(open("src-tauri/tauri.conf.json"))
name=config["productName"]
doc=config["bundle"]["fileAssociations"][0]
uti=doc["exportedType"]
with open(sys.argv[1],"wb") as out:
    plistlib.dump(dict(
        CFBundleIdentifier=config["identifier"], CFBundleExecutable="nerolisubs",
        CFBundleDisplayName=name, CFBundleName=name, CFBundlePackageType="APPL",
        CFBundleShortVersionString=config["version"], CFBundleVersion=config["version"],
        CFBundleIconFile="icon.icns", LSMinimumSystemVersion="11.0",
        NSHighResolutionCapable=True, CFBundleDevelopmentRegion="English",
        CFBundleDocumentTypes=[dict(CFBundleTypeExtensions=doc["ext"],
            CFBundleTypeIconFile="nsubs.icns",CFBundleTypeName=doc["name"],
            CFBundleTypeRole=doc["role"],LSHandlerRank="Default",LSItemContentTypes=[uti["identifier"]])],
        UTExportedTypeDeclarations=[dict(UTTypeIdentifier=uti["identifier"],
            UTTypeConformsTo=uti["conformsTo"],UTTypeDescription=doc["description"],
            UTTypeTagSpecification={"public.filename-extension":doc["ext"],"public.mime-type":doc["mimeType"]})]
    ),out)
PY
"$signer" sign "$app"
for exe in "$app"/Contents/MacOS/nerolisubs{,-cli}; do
  test -x "$exe"
  file "$exe" | grep -F "Mach-O 64-bit ${ARCH/aarch64/arm64}"
  python3 - "$exe" <<'CHECK'
# Ad-hoc signatures have no CMS signer. Verify every SHA-256 code page.
import hashlib,struct,sys
data=open(sys.argv[1],"rb").read()
pos=32
for _ in range(struct.unpack_from("<I",data,16)[0]):
    cmd,size=struct.unpack_from("<II",data,pos)
    if cmd==0x1d:
        offset,length=struct.unpack_from("<II",data,pos+8)
        break
    pos+=size
else:
    sys.exit("missing LC_CODE_SIGNATURE")
blob=data[offset:offset+length]
magic,total,count=struct.unpack_from(">3I",blob)
assert magic==0xfade0cc0 and total<=len(blob)
for i in range(count):
    kind,start=struct.unpack_from(">II",blob,12+8*i)
    if kind==0:
        break
else:
    sys.exit("missing CodeDirectory")
cd=blob[start:]
magic,length,version,flags,base,ident,special,n,limit=struct.unpack_from(">9I",cd)
assert magic==0xfade0c02 and flags&2 and limit==offset and cd[36:38]==bytes([32,2])
page=1<<cd[39]
assert n==(limit+page-1)//page
for i in range(n):
    digest=hashlib.sha256(data[i*page:min(limit,(i+1)*page)]).digest()
    assert digest==cd[base+i*32:base+(i+1)*32]
CHECK
done
dmg="artifacts/NeroliSubs-$version-macos-$ARCH.dmg"
genisoimage -quiet -V NeroliSubs -R -D -o volume.iso image
isoinfo -R -f -i volume.iso | grep -Fx /NeroliSubs.app/Contents/MacOS/nerolisubs

curl -fsSL --retry 3 https://github.com/planetbeing/libdmg-hfsplus/archive/7ac55ec64c96f7800d9818ce64c79670e7f02b67.tar.gz | tar xz
# This writer includes FindOpenSSL directly, ignoring CMAKE_DISABLE_FIND_PACKAGE.
sed -i 's/^INCLUDE(FindOpenSSL)/set(OPENSSL_FOUND FALSE)/' libdmg-hfsplus-*/dmg/CMakeLists.txt
cmake -S libdmg-hfsplus-* -B dmg-build -DCMAKE_C_FLAGS=-fcommon -DCMAKE_DISABLE_FIND_PACKAGE_OpenSSL=TRUE
cmake --build dmg-build --target dmg-bin -j2
dmg-build/dmg/dmg dmg volume.iso "$dmg"
dmg-build/dmg/dmg iso "$dmg" roundtrip.iso
cmp volume.iso roundtrip.iso
