import { CommandPermissionLevel, CustomCommandParamType, LocationWaypoint, Player, system, world, type Vector3 } from "@minecraft/server";

const prefix = "bizcub:death_locator.point.";
const compassKey = "bizcub:death_locator.compass";
const textureSelector = {
    textureBoundsList: [{
        lowerBound: 0,
        texture: { path: "textures/ui/death_locator_skull", iconWidth: 1, iconHeight: 1 }
    }]
};

type Point = { owner: string; dimension: string; location: Vector3 };
type Marker = Point & { waypoint: LocationWaypoint };
const markers = new Map<string, Marker>();

function register(key: string, point: Point) {
    const waypoint = new LocationWaypoint({
        ...point.location,
        dimension: world.getDimension(point.dimension)
    }, textureSelector);
    markers.set(key, { ...point, waypoint });
}

function clear(key: string, marker: Marker) {
    marker.waypoint.remove();
    markers.delete(key);
    world.setDynamicProperty(key, undefined);
}

world.afterEvents.worldLoad.subscribe(() => {
    for (const key of world.getDynamicPropertyIds()) {
        if (!key.startsWith(prefix)) continue;
        const value = world.getDynamicProperty(key);
        if (typeof value === "string") register(key, JSON.parse(value));
    }
});

world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
    if (!(deadEntity instanceof Player)) return;
    const { x, y, z } = deadEntity.location;
    const location = { x: Math.floor(x), y: Math.floor(y), z: Math.floor(z) };
    const point = { owner: deadEntity.id, dimension: deadEntity.dimension.id, location };
    const key = prefix + [point.owner, point.dimension, location.x, location.y, location.z].join(".");
    if (markers.has(key)) return;
    world.setDynamicProperty(key, JSON.stringify(point));
    register(key, point);
});

function hasCompass(player: Player) {
    const inventory = player.getComponent("minecraft:inventory")?.container;
    if (!inventory) return false;
    for (let i = 0; i < inventory.size; i++) {
        if (inventory.getItem(i)?.typeId === "minecraft:recovery_compass") return true;
    }
    return false;
}

function distanceSquared(a: Vector3, b: Vector3) {
    return (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;
}

system.runInterval(() => {
    if (!markers.size) return;
    const players = world.getAllPlayers();
    const visible = world.getDynamicProperty(compassKey) !== true || players.some(hasCompass);
    for (const player of players) {
        if (!player.isValid || !player.getComponent("minecraft:health")?.currentValue) continue;
        const { id, location, dimension, locatorBar } = player;
        const candidates: { waypoint: LocationWaypoint; distance: number }[] = [];
        let slots = locatorBar.maxCount - locatorBar.count;
        for (const [key, marker] of markers) {
            const sameDimension = dimension.id === marker.dimension;
            const distance = distanceSquared(location, marker.location);
            if (sameDimension && marker.owner === id && distance <= 4) {
                if (locatorBar.hasWaypoint(marker.waypoint)) slots++;
                clear(key, marker);
                continue;
            }
            if (locatorBar.hasWaypoint(marker.waypoint)) slots++;
            if (visible && sameDimension) candidates.push({ waypoint: marker.waypoint, distance });
        }
        if (candidates.length > slots) candidates.sort((a, b) => a.distance - b.distance);
        const selected = new Set(candidates.slice(0, slots).map(entry => entry.waypoint));
        for (const { waypoint } of markers.values()) {
            if (!selected.has(waypoint) && locatorBar.hasWaypoint(waypoint)) locatorBar.removeWaypoint(waypoint);
        }
        for (const waypoint of selected) {
            if (!locatorBar.hasWaypoint(waypoint)) locatorBar.addWaypoint(waypoint);
        }
    }
}, 5);

system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
    const action = "bizcub:death_locator_action";
    customCommandRegistry.registerEnum(action, [
        "use_recovery_compass", "dont_use_recovery_compass", "clear_my_points", "clear_all_points"
    ]);
    customCommandRegistry.registerCommand({
        name: "bizcub:death_locator",
        description: "commands.bizcub.death_locator.description",
        permissionLevel: CommandPermissionLevel.Any,
        cheatsRequired: false,
        mandatoryParameters: [{ name: action, type: CustomCommandParamType.Enum }]
    }, (origin, command: string) => {
        const player = origin.sourceEntity;
        if (!(player instanceof Player)) return undefined;
        system.run(() => {
            if (!player.isValid) return;
            if (command === "clear_my_points" || command === "clear_all_points") {
                for (const [key, marker] of markers) {
                    if (command === "clear_all_points" || marker.owner === player.id) clear(key, marker);
                }
            } else {
                world.setDynamicProperty(compassKey, command === "use_recovery_compass");
            }
            const message = { translate: "death_locator." + command };
            if (command === "clear_my_points") player.sendMessage(message);
            else world.sendMessage(message);
        });
        return undefined;
    });
});
