/** A room id. Room version 12 ids have no server part, older ones end with `:server`. */
export const ROOM_ID = /^![^\s:]{1,255}(:[^\s]{1,255})?$/
