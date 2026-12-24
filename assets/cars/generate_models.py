"""Generate the three original low-poly GLB vehicles using Blender.

The shapes are stylized after a German hatchback, a Soviet compact 4x4 and a
boxy German off-roader. They carry no manufacturer badges or logos.

Run with (Blender 4.1 or newer):
  blender --background --factory-startup --python assets/cars/generate_models.py -- assets/cars

Conventions: Blender +Y is the front, +Z is up, and the origin is the center
of the physics collider, so the tyres touch the ground at Z = -height / 2.
The glTF export turns +Y into -Z, the game's forward direction.
"""
import math
import sys
from collections import defaultdict
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

# Collider sizes (width, height, length) from VEHICLES in shared/src/index.ts.
CARS = {
    "compact": (1.8, 1.35, 3.8),
    "niva": (2.0, 1.7, 4.1),
    "heavy": (2.25, 1.95, 4.6),
}

# name: (base color, roughness, metallic, emission strength)
MATERIALS = {
    "PlayerPaint": ((.75, .23, .065), .38, .2, 0),
    "Glass": ((.02, .05, .07), .08, .4, 0),
    "Graphite": ((.026, .03, .035), .7, 0, 0),
    "Tires": ((.016, .017, .019), .92, 0, 0),
    "Alloy": ((.55, .58, .61), .3, .55, 0),
    "Chrome": ((.82, .84, .87), .18, .6, 0),
    "Headlights": ((.95, .93, .84), .15, 0, .7),
    "Tail lights": ((.72, .025, .02), .25, 0, .4),
    "Indicators": ((1, .42, .04), .3, 0, .25),
    "Plate": ((.86, .87, .83), .55, 0, 0),
}
PAINT, GLASS, TRIM, TIRE, ALLOY, CHROME, LAMP, TAIL, AMBER, PLATE = range(len(MATERIALS))


def linear(g0, v0, g1, v1):
    """Half width that changes linearly with height, keeping side faces planar."""
    return lambda g: v0 + (v1 - v0) * (g - g0) / (g1 - g0)


def constant(value):
    return value if callable(value) else (lambda g: value)


def round_arch(cx, cg, radius, bottom, steps=10):
    """Wheel arch points from the rear to the front over the top of a circle."""
    s = max(-1.0, min(1.0, (bottom - cg) / radius))
    a0, a1 = math.pi - math.asin(s), math.asin(s)
    return [(cx + radius * math.cos(a0 + (a1 - a0) * i / steps),
             cg + radius * math.sin(a0 + (a1 - a0) * i / steps)) for i in range(steps + 1)]


def sym_arch(cx, rear_half):
    """Mirror the rear half of an arch, given as (dy < 0, height) from bottom to top."""
    return [(cx + dy, g) for dy, g in rear_half] + [(cx - dy, g) for dy, g in reversed(rear_half)]


def shrink(points, cx, cg, distance):
    result = []
    for y, g in points:
        offset = Vector((y - cx, g - cg))
        offset.length = max(offset.length - distance, 0)
        result.append((cx + offset.x, max(cg + offset.y, points[0][1])))
    return result


def chamfer(points, size):
    if size <= 0:
        return points
    result = []
    for index, point in enumerate(points):
        p = Vector(point)
        for neighbor in (points[index - 1], points[(index + 1) % len(points)]):
            edge = Vector(neighbor) - p
            result.append(tuple(p + edge.normalized() * min(size, edge.length * 0.45)))
    return result


class Builder:
    """Accumulates one mesh. Heights (g) are measured from the ground when ground is set."""

    def __init__(self, ground=0.0):
        self.bm = bmesh.new()
        self.ground = ground

    def vert(self, x, y, g):
        return self.bm.verts.new((x, y, g + self.ground))

    def bevel(self, faces, width, segments=2, angle=30):
        if width <= 0:
            return
        self.bm.normal_update()
        edges = {edge for face in faces for edge in face.edges
                 if len(edge.link_faces) == 2 and edge.calc_face_angle(0) > math.radians(angle)}
        if edges:
            bmesh.ops.bevel(self.bm, geom=list(edges), offset=width, offset_type="OFFSET",
                            segments=segments, profile=0.5, affect="EDGES", clamp_overlap=True,
                            material=-1)

    def prism(self, outline, mat, half=None, x=None, bevel=0.0, segments=2, under=None):
        """Extrude a side outline of (y, height) points between two X positions."""
        if x is None:
            half_width = constant(half)
            x = (lambda g: -half_width(g), half_width)
        x0, x1 = constant(x[0]), constant(x[1])
        a = [self.vert(x0(g), y, g) for y, g in outline]
        b = [self.vert(x1(g), y, g) for y, g in outline]
        faces = [self.bm.faces.new(a), self.bm.faces.new(b[::-1])]
        for i in range(len(outline)):
            j = (i + 1) % len(outline)
            faces.append(self.bm.faces.new((a[i], a[j], b[j], b[i])))
        bmesh.ops.recalc_face_normals(self.bm, faces=faces)
        for face in faces:
            face.normal_update()
            face.material_index = under if under is not None and face.normal.z < -0.6 else mat
        self.bevel(faces, bevel, segments)

    def transformed(self, verts, matrix, mat, bevel, segments):
        bmesh.ops.transform(self.bm, matrix=matrix, verts=verts)
        faces = list({face for vert in verts for face in vert.link_faces})
        for face in faces:
            face.material_index = mat
        self.bevel(faces, bevel, segments)
        return faces

    def cube(self, center, size, mat, bevel=0.0, segments=1, matrix=None):
        verts = bmesh.ops.create_cube(self.bm, size=1.0)["verts"]
        if matrix is None:
            x, y, g = center
            matrix = Matrix.Translation((x, y, g + self.ground))
        local = Matrix.Diagonal((*size, 1.0))
        place = matrix
        return self.transformed(verts, place @ local, mat, bevel, segments)

    def cylinder(self, center, radius, depth, mat, axis="x", segments=16, bevel=0.0, bevel_segments=2):
        verts = bmesh.ops.create_cone(self.bm, cap_ends=True, cap_tris=False, segments=segments,
                                      radius1=radius, radius2=radius, depth=depth)["verts"]
        rotation = {"x": Matrix.Rotation(math.pi / 2, 4, "Y"),
                    "y": Matrix.Rotation(math.pi / 2, 4, "X"),
                    "z": Matrix.Identity(4)}[axis]
        x, y, g = center
        return self.transformed(verts, Matrix.Translation((x, y, g + self.ground)) @ rotation,
                                mat, bevel, bevel_segments)

    def pane(self, points, mat, normal):
        face = self.bm.faces.new([self.vert(*point) for point in points])
        face.material_index = mat
        face.normal_update()
        if face.normal.dot(Vector(normal)) < 0:
            face.normal_flip()

    def side_pane(self, outline, half_width, mat=GLASS, out=0.006, corner=0.03):
        """A window on a side face; half_width must match the face it sits on."""
        for side in (-1, 1):
            points = [(side * (half_width(g) + out), y, g) for y, g in chamfer(outline, corner)]
            self.pane(points, mat, (side, 0, 0))

    def slope_pane(self, bottom, top, half_width, facing, inset=0.08, t=(0.1, 0.92),
                   mat=GLASS, out=0.006, corner=0.05):
        """A window on a sloped front or rear face between two outline points."""
        (yb, gb), (yt, gt) = bottom, top
        normal = Vector((gt - gb, yb - yt)).normalized()
        if normal.x * facing < 0:
            normal.negate()

        def point(tt, u):
            y, g = yb + (yt - yb) * tt, gb + (gt - gb) * tt
            return (u * (half_width(g) - inset), y + normal.x * out, g + normal.y * out)

        # Chamfer in meters across and along the face, then map back to (u, t).
        across = half_width((gb + gt) / 2) - inset
        along = math.hypot(yt - yb, gt - gb)
        metric = [(u * across, tt * along) for u, tt in ((-1, t[0]), (1, t[0]), (1, t[1]), (-1, t[1]))]
        corners = [(s / across, d / along) for s, d in chamfer(metric, corner)]
        self.pane([point(tt, u) for u, tt in corners], mat, (0, normal.x, normal.y))

    def finish(self, name, materials, smooth_angle=40):
        mesh = bpy.data.meshes.new(name)
        self.bm.to_mesh(mesh)
        self.bm.free()
        for item in materials:
            mesh.materials.append(item)
        weighted_normals(mesh, math.radians(smooth_angle))
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        return obj


def weighted_normals(mesh, angle):
    """Face-area weighted normals: flat panels stay flat, bevels shade round."""
    mesh.shade_smooth()
    mesh.set_sharp_from_angle(angle=angle)
    limit = math.cos(angle)
    around = defaultdict(list)
    for polygon in mesh.polygons:
        for vertex in polygon.vertices:
            around[vertex].append(polygon)
    normals = [None] * len(mesh.loops)
    for polygon in mesh.polygons:
        for loop in polygon.loop_indices:
            total = Vector()
            for other in around[mesh.loops[loop].vertex_index]:
                if other.normal.dot(polygon.normal) >= limit:
                    total += other.normal * other.area
            normals[loop] = total.normalized() if total.length else polygon.normal.copy()
    mesh.normals_split_custom_set(normals)


def wheel(name, location, radius, depth, side, style, materials):
    """A tyre with a dished rim; the empty pivot's local X axis is the axle."""
    pivot = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(pivot)
    pivot.location = location

    b = Builder()
    b.cylinder((0, 0, 0), radius, depth, TIRE, "x", 24, bevel=0.035)
    b.bm.normal_update()
    cap = max(b.bm.faces, key=lambda face: face.normal.x * side)
    bmesh.ops.inset_region(b.bm, faces=[cap], thickness=radius * 0.27, depth=0, use_even_offset=True)
    cap.material_index = ALLOY
    dish = 0.03
    for vert in cap.verts:
        vert.co.x -= side * dish
    face_x = side * (depth / 2 - dish)

    def spoke(angle, width, inner, outer, thickness=0.03):
        matrix = (Matrix.Rotation(angle, 4, "X") @
                  Matrix.Translation((face_x + side * thickness * 0.4, 0, (inner + outer) / 2)))
        b.cube(None, (thickness, width, outer - inner), ALLOY, matrix=matrix)

    rim = radius * 0.73
    if style == "alloy5":
        for index in range(5):
            spoke(index * math.tau / 5, radius * 0.17, radius * 0.2, rim)
        b.cylinder((face_x + side * 0.025, 0, 0), radius * 0.24, 0.04, ALLOY, "x", 12)
        b.cylinder((face_x + side * 0.045, 0, 0), radius * 0.1, 0.012, TRIM, "x", 10)
    elif style == "alloy10":
        for index in range(5):
            for offset in (-0.13, 0.13):
                spoke(index * math.tau / 5 + offset, radius * 0.07, radius * 0.2, rim)
        b.cylinder((face_x + side * 0.022, 0, 0), radius * 0.22, 0.035, ALLOY, "x", 12)
        b.cylinder((face_x + side * 0.04, 0, 0), radius * 0.09, 0.012, CHROME, "x", 10)
    else:  # Painted steel wheel with a domed hub cap and vent holes.
        b.cylinder((face_x + side * 0.012, 0, 0), radius * 0.42, 0.024, CHROME, "x", 16)
        b.cylinder((face_x + side * 0.028, 0, 0), radius * 0.13, 0.012, TRIM, "x", 8)
        for index in range(6):
            angle = index * math.tau / 6
            b.cylinder((face_x + side * 0.002, math.cos(angle) * radius * 0.58,
                        math.sin(angle) * radius * 0.58), radius * 0.055, 0.006, TRIM, "x", 8)

    # Child names must not start with "Wheel_": the client spins only the pivots.
    tyre = b.finish("Tyre" + name[5:], materials, 35)
    tyre.parent = pivot


def add_wheels(height, axles, radius, depth, track, style, materials):
    for axle, y in zip("FR", axles):
        for side in (-1, 1):
            wheel(f"Wheel_{axle}{'L' if side < 0 else 'R'}",
                  (side * track, y, radius - height / 2), radius, depth, side, style, materials)


def wells(b, arches, centers, cg, half):
    """Dark blocks inside the arches hide the gap between the tyres and the body."""
    for arch, cx in zip(arches, centers):
        b.prism(shrink(arch, cx, cg, 0.02), TRIM, half=half)


def golf(materials):
    w, h, length = CARS["compact"]
    b = Builder(-h / 2)
    radius, depth, front, rear, bottom = 0.34, 0.24, 1.15, -1.24, 0.20
    arches = [round_arch(rear, radius, 0.40, bottom), round_arch(front, radius, 0.40, bottom)]
    body_half = linear(0.2, 0.838, 0.98, 0.811)
    b.prism([(1.85, 0.21), (1.91, 0.33), (1.93, 0.52), (1.93, 0.74), (1.88, 0.815), (1.40, 0.85),
             (0.82, 0.88), (-1.55, 0.925), (-1.80, 0.92), (-1.88, 0.84), (-1.91, 0.62),
             (-1.90, 0.36), (-1.83, 0.21)] + arches[0] + arches[1],
            PAINT, half=body_half, bevel=0.035, under=TRIM)

    glass_half = linear(0.84, 0.80, 1.35, 0.645)
    b.prism([(0.88, 0.84), (0.05, 1.335), (-0.25, 1.35), (-1.40, 1.335), (-1.58, 1.31),
             (-1.81, 0.94), (-1.81, 0.84)], PAINT, half=glass_half, bevel=0.045)
    b.slope_pane((0.88, 0.84), (0.05, 1.335), glass_half, 1, inset=0.07, t=(0.13, 0.93))
    b.slope_pane((-1.81, 0.94), (-1.58, 1.31), glass_half, -1, inset=0.1, t=(0.1, 0.86))
    # The wide C-pillar, parallel to the upright hatch, is the hatchback's signature.
    b.side_pane([(0.65, 0.93), (0.08, 1.27), (-0.17, 1.27), (-0.17, 0.93)], glass_half)
    b.side_pane([(-0.27, 0.93), (-0.27, 1.27), (-0.95, 1.26), (-1.16, 0.93)], glass_half)
    b.side_pane([(-0.17, 0.93), (-0.17, 1.27), (-0.27, 1.27), (-0.27, 0.93)], glass_half,
                mat=TRIM, corner=0)
    b.cube((0, -1.55, 1.325), (1.20, 0.20, 0.035), PAINT, 0.012)

    # Front: slim headlamps joined by a narrow grille and a bright strip.
    for side in (-1, 1):
        b.cube((side * 0.56, 1.905, 0.70), (0.42, 0.06, 0.11), LAMP, 0.015)
        b.cube((side * 0.64, 1.905, 0.38), (0.17, 0.05, 0.07), TRIM, 0.01)
        b.cube((side * 0.60, -1.855, 0.865), (0.47, 0.1, 0.11), TAIL, 0.015)
        b.cube((side * 0.86, 0.66, 0.965), (0.12, 0.13, 0.11), PAINT, 0.025, 2)
        b.cube((side * 0.80, 0.66, 0.935), (0.08, 0.05, 0.04), TRIM)
        b.cube((side * 0.83, -0.025, 0.25), (0.03, 1.5, 0.08), TRIM, 0.01)
        # Sharp shoulder line along the doors.
        b.cube((side * 0.818, 0.05, 0.79), (0.012, 3.4, 0.02), PAINT)
        for y in (0.12, -0.70):
            b.cube((side * 0.815, y, 0.85), (0.02, 0.12, 0.03), CHROME, 0.006)
    b.cube((0, 1.912, 0.69), (0.70, 0.05, 0.085), TRIM)
    b.cube((0, 1.93, 0.723), (1.30, 0.012, 0.014), CHROME)
    b.cube((0, 1.905, 0.38), (0.95, 0.05, 0.14), TRIM, 0.02)
    b.cube((0, 1.932, 0.53), (0.46, 0.012, 0.1), PLATE)
    b.cube((0, -1.885, 0.29), (1.55, 0.05, 0.12), TRIM, 0.02)
    b.cube((0, -1.915, 0.62), (0.46, 0.012, 0.1), PLATE)
    wells(b, arches, (rear, front), radius, 0.58)
    b.finish("Body", materials)
    add_wheels(h, (front, rear), radius, depth, 0.72, "alloy10", materials)


def niva(materials):
    w, h, length = CARS["niva"]
    b = Builder(-h / 2)
    radius, depth, front, rear, bottom = 0.37, 0.25, 1.30, -1.12, 0.28
    half_arch = [(-0.50, bottom), (-0.47, 0.62), (-0.40, 0.79), (-0.31, 0.845)]
    arches = [sym_arch(rear, half_arch), sym_arch(front, half_arch)]
    b.prism([(1.99, 0.30), (2.05, 0.40), (2.06, 0.87), (2.01, 0.95), (1.40, 1.0), (0.86, 1.035),
             (-1.94, 1.05), (-2.04, 1.02), (-2.06, 0.42), (-2.0, 0.30)] + arches[0] + arches[1],
            PAINT, half=0.93, bevel=0.035, under=TRIM)

    glass_half = linear(1.0, 0.905, 1.70, 0.80)
    b.prism([(0.93, 1.0), (0.36, 1.665), (0.27, 1.70), (-1.86, 1.70), (-1.95, 1.66),
             (-2.0, 1.04), (-2.0, 1.0)], PAINT, half=glass_half, bevel=0.04)
    b.slope_pane((0.93, 1.0), (0.36, 1.665), glass_half, 1, inset=0.07, t=(0.11, 0.93))
    b.slope_pane((-2.0, 1.04), (-1.95, 1.66), glass_half, -1, inset=0.13, t=(0.14, 0.9))
    b.side_pane([(0.77, 1.09), (0.32, 1.62), (-0.42, 1.62), (-0.42, 1.09)], glass_half)
    b.side_pane([(-0.54, 1.09), (-0.54, 1.62), (-1.80, 1.62), (-1.87, 1.55), (-1.87, 1.09)], glass_half)
    # The door's quarter vent window divider.
    b.side_pane([(0.535, 1.09), (0.535, 1.40), (0.505, 1.40), (0.505, 1.09)], glass_half,
                mat=TRIM, out=0.009, corner=0)

    # Full-width grille with round headlamps at its ends.
    b.cube((0, 2.055, 0.765), (1.72, 0.04, 0.26), TRIM, 0.01)
    for g in (0.70, 0.765, 0.83):
        b.cube((0, 2.078, g), (0.96, 0.012, 0.022), CHROME)
    for side in (-1, 1):
        b.cylinder((side * 0.70, 2.07, 0.765), 0.115, 0.03, CHROME, "y", 20)
        b.cylinder((side * 0.70, 2.083, 0.765), 0.095, 0.02, LAMP, "y", 20)
        b.cube((side * 0.70, 2.065, 0.575), (0.16, 0.03, 0.06), AMBER, 0.008)
        for y in (2.0, -2.0):
            b.cube((side * 0.925, y * 0.96, 0.43), (0.07, 0.30, 0.15), TRIM, 0.02)
        b.cube((side * 0.76, -2.07, 0.64), (0.24, 0.03, 0.24), TAIL, 0.01)
        b.cube((side * 0.76, -2.07, 0.80), (0.24, 0.03, 0.08), AMBER, 0.008)
        b.cube((side * 0.815, -0.80, 1.665), (0.035, 2.2, 0.035), TRIM, 0.01)
        b.cube((side * 0.98, 0.70, 1.15), (0.08, 0.07, 0.15), TRIM, 0.02, 2)
        b.cube((side * 0.935, 0.70, 1.11), (0.08, 0.03, 0.03), TRIM)
        b.cube((side * 0.935, -0.30, 1.0), (0.02, 0.12, 0.03), CHROME, 0.006)
        b.cube((side * 0.932, 1.55, 0.92), (0.015, 0.06, 0.03), AMBER)
    for y in (2.03, -2.03):
        b.cube((0, y, 0.43), (1.90, 0.10, 0.15), TRIM, 0.025, 2)
    b.cube((0, 2.083, 0.43), (0.46, 0.012, 0.1), PLATE)
    b.cube((0, -2.06, 0.72), (0.46, 0.012, 0.1), PLATE)
    wells(b, arches, (rear, front), radius, 0.66)
    b.finish("Body", materials)
    add_wheels(h, (front, rear), radius, depth, 0.805, "steel", materials)


def gelaende(materials):
    w, h, length = CARS["heavy"]
    b = Builder(-h / 2)
    radius, depth, front, rear, bottom = 0.41, 0.30, 1.50, -1.22, 0.32
    half_arch = [(-0.56, bottom), (-0.56, 0.78), (-0.53, 0.89), (-0.47, 0.96), (-0.38, 0.995)]
    flare_half = [(-0.64, bottom), (-0.64, 0.80), (-0.61, 0.93), (-0.54, 1.02), (-0.43, 1.055)]
    arches = [sym_arch(rear, half_arch), sym_arch(front, half_arch)]
    b.prism([(2.16, 0.34), (2.19, 0.42), (2.19, 1.10), (2.15, 1.145), (1.10, 1.175), (-1.99, 1.18),
             (-2.04, 1.15), (-2.05, 0.42), (-2.02, 0.34)] + arches[0] + arches[1],
            PAINT, half=1.0, bevel=0.03, under=TRIM)
    for cx, arch in zip((rear, front), arches):
        flare = sym_arch(cx, flare_half) + arch[::-1]
        for side in (-1, 1):
            b.prism(flare, PAINT, x=(side * 0.97, side * 1.07), bevel=0.015, under=TRIM)

    # Nearly vertical glass and a flat roof.
    glass_half = linear(1.15, 0.975, 1.95, 0.9125)
    b.prism([(1.07, 1.15), (0.87, 1.885), (0.80, 1.95), (-1.95, 1.95), (-2.01, 1.90),
             (-2.03, 1.17), (-2.03, 1.15)], PAINT, half=glass_half, bevel=0.03)
    b.slope_pane((1.07, 1.15), (0.87, 1.885), glass_half, 1, inset=0.08, t=(0.1, 0.94), corner=0.02)
    b.slope_pane((-2.03, 1.15), (-2.01, 1.90), glass_half, -1, inset=0.1, t=(0.2, 0.92), corner=0.02)
    for outline in ([(0.945, 1.24), (0.78, 1.84), (0.02, 1.84), (0.02, 1.24)],
                    [(-0.09, 1.24), (-0.09, 1.84), (-0.93, 1.84), (-0.93, 1.24)],
                    [(-1.05, 1.24), (-1.05, 1.84), (-1.89, 1.84), (-1.89, 1.24)]):
        b.side_pane(outline, glass_half, corner=0.02)

    for side in (-1, 1):
        # Round lamps in the wings and the indicator pods on top of them.
        b.cylinder((side * 0.74, 2.20, 0.92), 0.165, 0.035, TRIM, "y", 24)
        b.cylinder((side * 0.74, 2.215, 0.92), 0.14, 0.02, LAMP, "y", 24)
        b.cube((side * 0.78, 2.06, 1.175), (0.26, 0.18, 0.05), PAINT, 0.012)
        b.cube((side * 0.78, 2.11, 1.205), (0.22, 0.08, 0.05), AMBER, 0.012)
        b.cylinder((side * 0.72, 2.30, 0.53), 0.045, 0.012, LAMP, "y", 12)
        # Side bead, running boards, exposed door hinges, handles, mirrors and drip rails.
        b.cube((side * 1.005, 0.08, 1.10), (0.025, 4.10, 0.035), PAINT, 0.008)
        b.cube((side * 1.0, 0.14, 0.37), (0.16, 1.44, 0.05), TRIM, 0.01)
        for y in (0.84, -0.12):
            for g in (0.72, 1.0):
                b.cube((side * 1.012, y, g), (0.035, 0.07, 0.09), TRIM, 0.008)
        for y in (0.10, -0.95):
            b.cube((side * 1.012, y, 1.03), (0.025, 0.14, 0.035), CHROME, 0.006)
        b.cube((side * 1.10, 0.95, 1.30), (0.10, 0.10, 0.20), TRIM, 0.02, 2)
        b.cube((side * 1.03, 0.95, 1.26), (0.12, 0.04, 0.04), TRIM)
        b.cube((side * 0.93, -0.55, 1.90), (0.04, 2.8, 0.04), TRIM, 0.01)
        b.cube((side * 0.86, -2.06, 0.66), (0.20, 0.03, 0.30), TAIL, 0.01)
        b.cube((side * 0.86, -2.06, 0.855), (0.20, 0.03, 0.09), AMBER, 0.008)
    b.cube((0, 2.19, 0.92), (0.98, 0.04, 0.30), TRIM, 0.01)
    for g in (0.84, 0.92, 1.0):
        b.cube((0, 2.213, g), (0.90, 0.015, 0.03), CHROME)
    b.cube((0, 2.235, 0.52), (2.02, 0.13, 0.20), TRIM, 0.025, 2)
    b.cube((0, 2.305, 0.52), (0.46, 0.012, 0.1), PLATE)
    b.cube((0, -2.10, 0.46), (2.02, 0.11, 0.17), TRIM, 0.025, 2)
    b.cube((0, -2.058, 0.60), (0.46, 0.012, 0.1), PLATE)
    # Spare wheel on the side-hinged tailgate.
    b.cylinder((0, -2.17, 1.02), 0.37, 0.24, TIRE, "y", 24, 0.04)
    b.cylinder((0, -2.29, 1.02), 0.31, 0.02, TRIM, "y", 24)
    b.cylinder((0, -2.297, 1.02), 0.22, 0.01, PAINT, "y", 24)
    wells(b, arches, (rear, front), radius, 0.74)
    b.finish("Body", materials)
    add_wheels(h, (front, rear), radius, depth, 0.91, "alloy5", materials)


def reset_scene():
    for collection in (bpy.data.objects, bpy.data.meshes, bpy.data.materials):
        for item in list(collection):
            collection.remove(item)


def make_materials():
    result = []
    for name, (color, roughness, metallic, emission) in MATERIALS.items():
        item = bpy.data.materials.new(name)
        item.use_nodes = True
        shader = item.node_tree.nodes["Principled BSDF"]
        shader.inputs["Base Color"].default_value = (*color, 1)
        shader.inputs["Roughness"].default_value = roughness
        shader.inputs["Metallic"].default_value = metallic
        if emission:
            shader.inputs["Emission Color"].default_value = (*color, 1)
            shader.inputs["Emission Strength"].default_value = emission
        result.append(item)
    return result


output = Path(sys.argv[sys.argv.index("--") + 1]) if "--" in sys.argv else Path(".")
output.mkdir(parents=True, exist_ok=True)
for name, build in (("compact", golf), ("niva", niva), ("heavy", gelaende)):
    reset_scene()
    build(make_materials())
    bpy.ops.export_scene.gltf(filepath=str(output / f"{name}.glb"), export_format="GLB",
                              export_yup=True, export_materials="EXPORT")
