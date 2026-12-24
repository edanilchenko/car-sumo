"""Generate the three original low-poly GLB vehicles using Blender.

Run with:
  blender --background --python assets/cars/generate_models.py -- assets/cars
"""
import math
import sys
from pathlib import Path
import bpy

CARS = {
    "compact": (1.8, 1.1, 3.8, 0.31, "sport"),
    "niva": (2.0, 1.3, 4.1, 0.30, "utility"),
    "heavy": (2.25, 1.45, 4.6, 0.29, "heavy"),
}


def material(name, color, roughness=0.6, metallic=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*color, 1)
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Metallic"].default_value = metallic
    return mat


def mesh(name, vertices, faces, materials, face_materials=None):
    data = bpy.data.meshes.new(name)
    data.from_pydata(vertices, [], faces)
    data.update()
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    for mat in materials:
        data.materials.append(mat)
    if face_materials:
        for polygon, index in zip(data.polygons, face_materials):
            polygon.material_index = index
    return obj


def box(name, location, size, mat, bevel=0.0, parent=None):
    bpy.ops.mesh.primitive_cube_add(size=1, location=location)
    obj = bpy.context.object
    obj.name = name
    obj.dimensions = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    if bevel:
        modifier = obj.modifiers.new("Chamfer", "BEVEL")
        modifier.width = bevel
        modifier.segments = 1
        bpy.ops.object.modifier_apply(modifier=modifier.name)
    if parent:
        obj.parent = parent
        obj.location = location
    return obj


def disc(name, center, radius, depth, mat, parent=None, axis="x", vertices=12):
    rotation = (0, math.pi / 2, 0) if axis == "x" else (math.pi / 2, 0, 0)
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth,
                                       location=center, rotation=rotation)
    obj = bpy.context.object
    obj.name = name
    obj.data.materials.append(mat)
    if parent:
        obj.parent = parent
        obj.location = center
    return obj


def hull(w, h, length, style, paint):
    # Sections ordered rear to front, with chamfered cross sections.
    profiles = [
        (-0.482, 0.36, -0.20, -0.01),
        (-0.39, 0.44, -0.29, 0.055),
        (0.29, 0.44, -0.29, 0.055),
        (0.48, 0.36, -0.20, -0.025),
    ]
    if style != "sport":
        profiles[0] = (-0.48, 0.41, -0.25, 0.04)
        profiles[-1] = (0.48, 0.41, -0.25, 0.035)
    vertices = []
    for y, half, low, top in profiles:
        a, z0, z1 = half*w, low*h, top*h
        inset, chamfer = 0.08*w, 0.09*h
        vertices.extend([
            (-a+inset, y*length, z0), (a-inset, y*length, z0),
            (a, y*length, z0+chamfer), (a, y*length, z1-chamfer),
            (a-inset, y*length, z1), (-a+inset, y*length, z1),
            (-a, y*length, z1-chamfer), (-a, y*length, z0+chamfer),
        ])
    faces = [tuple(range(8))]
    for layer in range(len(profiles)-1):
        a = layer*8
        b = a+8
        for corner in range(8):
            next_corner = (corner+1)%8
            faces.append((a+corner, b+corner, b+next_corner, a+next_corner))
    faces.append(tuple(reversed(range(len(vertices)-8, len(vertices)))))
    obj = mesh("Faceted chassis", vertices, faces, [paint])
    # Recalculate exterior normals.
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode="OBJECT")
    obj.select_set(False)


def cabin(w, h, length, style, paint, glass, trim):
    if style == "sport":
        rear_low, front_low, rear_top, front_top, roof_width = -.34, .27, -.23, .09, .30
    elif style == "utility":
        rear_low, front_low, rear_top, front_top, roof_width = -.42, .22, -.36, .13, .35
    else:
        rear_low, front_low, rear_top, front_top, roof_width = -.41, .19, -.35, .10, .36

    half = .39*w
    z0, z1 = .045*h, .43*h
    top_half = roof_width*w
    vertices = [
        (-half, rear_low*length, z0), (half, rear_low*length, z0),
        (half, front_low*length, z0), (-half, front_low*length, z0),
        (-top_half, rear_top*length, z1), (top_half, rear_top*length, z1),
        (top_half, front_top*length, z1), (-top_half, front_top*length, z1),
    ]
    faces = [(3,2,1,0),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7),(4,5,6,7)]
    mesh("Wraparound glass cabin", vertices, faces, [glass, paint], [0,0,0,0,0,1])
    roof_y = (rear_top+front_top)*length/2
    roof_l = (front_top-rear_top)*length
    roof_center, roof_height = (.455*h, .09*h) if style == "sport" else (.445*h, .05*h)
    box("Painted roof", (0,roof_y,roof_center), (2*top_half+.035*w,roof_l+.035*length,roof_height),
        paint, .018*h)
    # Dark window waist and center pillars.
    for sign in [-1, 1]:
        box("Window belt", (sign*.394*w,(rear_low+front_low)*length/2,.035*h),
            (.025*w,(front_low-rear_low)*length,.05*h),trim,.008*h)
        box("Door handle", (sign*.448*w,-.12*length,-.025*h), (.018*w,.11*length,.035*h),trim,.006*h)
    if style == "sport":
        box("Rear spoiler", (0,-.415*length,.11*h), (.74*w,.095*length,.065*h),trim,.02*h)
    else:
        rail_z = .492*h
        for sign in [-1,1]:
            box("Roof rail", (sign*.27*w,roof_y,rail_z), (.07*w,roof_l*.78,.03*h), trim,.012*h)
        if style == "utility":
            for off in [-.25,.25]:
                box("Roof crossbar", (0,roof_y+roof_l*off,.512*h),(.59*w,.045*length,.025*h),trim,.008*h)


def create_model(name, data, out):
    w, h, length, tire_fraction, style = data
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for mat in list(bpy.data.materials):
        bpy.data.materials.remove(mat, do_unlink=True)

    paint = material("PlayerPaint", (.75,.23,.065), .48, .12)
    glass = material("Glass", (.035,.095,.13), .2, .28)
    trim = material("Graphite", (.035,.047,.06), .64)
    tire = material("Tires", (.018,.021,.025), .83)
    hub = material("Alloy", (.35,.39,.42), .38, .52)
    lamp = material("Headlights", (.88,.83,.59), .25, .15)
    tail = material("Tail lights", (.67,.035,.026), .3, .1)
    hull(w,h,length,style,paint)
    cabin(w,h,length,style,paint,glass,trim)

    for sign in [-1,1]:
        y = sign * .477 * length
        box("Front bumper" if sign>0 else "Rear bumper", (0,y,-.15*h),
            (.83*w,.04*length,.16*h),trim,.025*h)
        for side in [-1,1]:
            if style == "utility" and sign > 0:
                disc("Round headlamp", (side*.28*w,.486*length,-.035*h), .075*h,
                     .015*length, lamp, axis="y", vertices=10)
            else:
                box("Headlamp" if sign>0 else "Rear lamp",
                    (side*.28*w,sign*.482*length,-.035*h),(.20*w,.018*length,.10*h),
                    lamp if sign>0 else tail,.018*h)
    box("Grille", (0,.486*length,-.04*h), (.32*w,.016*length,.11*h),trim,.012*h)
    box("Rear plate", (0,-.49*length,-.075*h), (.22*w,.012*length,.07*h),hub,.008*h)
    if style == "utility":
        disc("Rear spare", (0,-.47*length,.13*h),.15*h,.035*length,tire,axis="y")
        disc("Spare cover", (0,-.489*length,.13*h),.095*h,.012*length,trim,axis="y")
    if style == "heavy":
        box("Front protection bar", (0,.483*length,.10*h),(.62*w,.028*length,.05*h),trim,.012*h)
        for side in [-1, 1]:
            box("Protection bar mount", (side*.24*w,.483*length,.035*h),(.07*w,.028*length,.15*h),trim,.012*h)
    for side in [-1,1]:
        box("Rocker trim", (side*.435*w,0,-.18*h), (.045*w,.47*length,.08*h),trim,.018*h)
        # Four independent wheel pivots; local X is the axle in the exported GLB.
        for axle, y in [("F", .30*length), ("R", -.29*length)]:
            radius = tire_fraction*h
            depth = .15*w
            center = (side*(w/2-depth/2-.008), y, -h/2+radius+.005)
            pivot = bpy.data.objects.new("Wheel_"+axle+("L" if side<0 else "R"),None)
            bpy.context.collection.objects.link(pivot)
            pivot.location = center
            disc("Tire", (0,0,0), radius, depth,tire,parent=pivot,vertices=14)
            disc("Rim", (side*(depth/2+.002),0,0), radius*.62,.035*w,hub,parent=pivot,vertices=10)
            disc("Hub cap", (side*(depth/2+.021*w),0,0), radius*.24,.022*w,trim,parent=pivot,vertices=8)

    bpy.ops.export_scene.gltf(filepath=str(out / (name+".glb")), export_format="GLB",
                              export_yup=True, export_materials="EXPORT")


output = Path(sys.argv[sys.argv.index("--")+1]) if "--" in sys.argv else Path(".")
output.mkdir(parents=True, exist_ok=True)
for name, data in CARS.items():
    create_model(name, data, output)
