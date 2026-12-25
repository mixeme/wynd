<script lang="ts">
	import Avatar from '$ui/data/Avatar.svelte';
	import Icon, { type IconName } from '$ui/Icon.svelte';

	// Кто и когда — левая часть шапки карточки записи (3.1, 4.5, 5.2; план 47,
	// 1.8): аватар, имя, время. Был собран от руки в ленте, очереди, дне и на
	// экране записи. Для snippet `author` у PostCard.
	let {
		initial,
		color,
		src,
		name,
		time,
		icon,
		day,
		/** Идентичность лица в круге — для открытия карточки профиля. */
		identityId,
		/** Клик по имени/аватару — открыть карточку профиля (вместо записи). */
		onprofile
	}: {
		initial: string;
		color?: string;
		src?: string;
		name: string;
		/** «вчера, 20:40» или «в очереди». */
		time: string;
		/** Значок перед временем: часы у записи в очереди. */
		icon?: IconName;
		/** День записи, если он не день публикации, — строкой под временем
		 * (экран записи: справа в шапке уже правка и обложка). */
		day?: string;
		identityId?: string;
		onprofile?: (id: string) => void;
	} = $props();
</script>

{#if onprofile && identityId}
	<button
		type="button"
		class="av-btn"
		onclick={(e) => {
			e.stopPropagation();
			onprofile(identityId);
		}}
		aria-label="Профиль {name}"
	>
		<Avatar {initial} {color} {src} />
	</button>
	<div>
		<button
			type="button"
			class="name-btn"
			onclick={(e) => {
				e.stopPropagation();
				onprofile(identityId);
			}}>{name}</button
		>
	</div>
{:else}
	<Avatar {initial} {color} {src} />
	<div class="n">{name}</div>
{/if}
<div class="tm" class:tm-icon={Boolean(icon)}>
	{#if icon}<Icon name={icon} size="xs" />{/if}{time}
</div>
{#if day}<div class="tm tm-icon"><Icon name="day" size="xs" />{day}</div>{/if}

<style>
	/* Кнопки профиля (dd103c5c) живут в .pa без обёртки: кнопка — не блок,
	   имя и время рвались по словам («Olenu/ha», «декабр/я», дефект 25.12).
	   Имя — снова в блочной обёртке; кнопке аватара — та же внешняя форма,
	   что у Avatar в обычной ветке. */
	.av-btn {
		flex: 0 0 auto;
		display: block;
	}
	.name-btn {
		font-weight: 600;
	}
</style>
