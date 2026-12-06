// Categoría y (si se pide) subcategoría: la subcategoría solo ofrece las de la categoría elegida.
import { useQuery } from '@tanstack/react-query';
import { catalogApi, keys } from '../../lib/catalog/api';
import { SelectField } from '../SelectField';

interface CategoryFilterProps {
  categoryId: string;
  subcategoryId?: string;
  withSubcategory?: boolean;
  onChange: (next: { categoryId: string; subcategoryId: string }) => void;
}

export function CategoryFilter({
  categoryId,
  subcategoryId = '',
  withSubcategory = false,
  onChange,
}: CategoryFilterProps) {
  const categories = useQuery({
    queryKey: keys.categories,
    queryFn: ({ signal }) => catalogApi.categories(signal),
  });
  const list = categories.data?.items ?? [];
  const chosen = list.find((c) => String(c.id) === categoryId);
  return (
    <>
      <SelectField
        label="Categoría"
        placeholder="Todas las categorías"
        value={categoryId}
        options={list.map((c) => ({ value: String(c.id), label: c.name }))}
        onChange={(e) => onChange({ categoryId: e.target.value, subcategoryId: '' })}
      />
      {withSubcategory && (
        <SelectField
          label="Subcategoría"
          placeholder={categoryId ? 'Todas las subcategorías' : 'Elegí primero una categoría'}
          value={subcategoryId}
          disabled={!chosen}
          options={(chosen?.subcategories ?? []).map((s) => ({
            value: String(s.id),
            label: s.name,
          }))}
          onChange={(e) => onChange({ categoryId, subcategoryId: e.target.value })}
        />
      )}
    </>
  );
}
