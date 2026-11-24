'use strict';

(function (root) {
  function archiveItem(data, group, item, archivedAt) {
    const activePosition = group.items.indexOf(item);
    if (activePosition < 0) return null;
    const archivedBefore = data.archive.filter((entry) =>
      entry.groupId === group.id && entry.position <= activePosition).length;
    const entry = {
      item,
      groupId: group.id,
      groupName: group.name,
      position: activePosition + archivedBefore,
      archivedAt,
    };
    group.items.splice(activePosition, 1);
    data.pinned = data.pinned.filter((url) => url !== item[3]);
    data.archive.unshift(entry);
    return entry;
  }

  function restoreItem(data, entry, destinationId) {
    const archiveIndex = data.archive.indexOf(entry);
    if (archiveIndex < 0) return false;
    const originalGroup = data.groups.find((group) => group.id === entry.groupId);
    const destination = originalGroup || data.groups.find((group) => group.id === destinationId);
    if (!destination) return false;
    const archivedBefore = originalGroup ? data.archive.filter((archived) =>
      archived !== entry && archived.groupId === entry.groupId && archived.position < entry.position).length : 0;
    const position = originalGroup
      ? Math.min(entry.position - archivedBefore, destination.items.length)
      : destination.items.length;
    destination.items.splice(position, 0, entry.item);
    data.archive.splice(archiveIndex, 1);
    return true;
  }

  function deleteArchivedItem(data, entry) {
    const index = data.archive.indexOf(entry);
    if (index < 0) return false;
    data.archive.splice(index, 1);
    for (const archived of data.archive) {
      if (archived.groupId === entry.groupId && archived.position > entry.position) archived.position -= 1;
    }
    return true;
  }

  const api = { archiveItem, restoreItem, deleteArchivedItem };
  root.ArchiveOperations = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
