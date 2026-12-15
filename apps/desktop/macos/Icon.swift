import AppKit
let directory = CommandLine.arguments[1]
try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
for (name, pixels) in [("icon_16x16",16),("icon_16x16@2x",32),("icon_32x32",32),("icon_32x32@2x",64),("icon_128x128",128),("icon_128x128@2x",256),("icon_256x256",256),("icon_256x256@2x",512),("icon_512x512",512),("icon_512x512@2x",1024)] {
    let size = CGFloat(pixels)
    let image = NSImage(size: NSSize(width: size, height: size))
    image.lockFocus()
    NSColor(red: 0.15, green: 0.23, blue: 0.19, alpha: 1).setFill()
    NSBezierPath(roundedRect: NSRect(x: size*0.06,y: size*0.06,width:size*0.88,height:size*0.88),xRadius:size*0.2,yRadius:size*0.2).fill()
    let attributes: [NSAttributedString.Key: Any] = [.font:NSFont(name:"Georgia-Bold",size:size*0.67) ?? NSFont.boldSystemFont(ofSize:size*0.67),.foregroundColor:NSColor.white]
    let word = NSAttributedString(string:"S",attributes:attributes), bounds = word.size()
    word.draw(at:NSPoint(x:(size-bounds.width)/2,y:(size-bounds.height)/2+size*0.025))
    image.unlockFocus()
    let bitmap = NSBitmapImageRep(data:image.tiffRepresentation!)!
    try bitmap.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:directory+"/"+name+".png"))
}
